import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PresenceGateway } from '../presence/presence.gateway';
import { PrismaService } from '../prisma/prisma.service';
import { isWithinWindow, periodKeyFor } from './billing-window';
import { BillingSettingsService, PERIOD_MS } from './billing-settings.service';

const BATCH_SIZE = 4; // keep below the DB pool size (5)
/** The cron may fire a hair early; don't skip a customer for being 30s short. */
const SLACK_MS = 30_000;

type ChargeResult =
  | { status: 'charged'; balanceKobo: number; transaction: ChargedTx }
  | { status: 'insufficient' }
  | { status: 'duplicate' };

interface ChargedTx {
  id: string;
  amountKobo: number;
  balanceAfterKobo: number;
  createdAt: Date;
}

interface BillableUser {
  id: string;
  name: string;
}

@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);
  private running = false;
  /** Users already told they're locked out, so we don't re-emit every minute. */
  private readonly locked = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: PresenceGateway,
    private readonly settings: BillingSettingsService,
  ) {}

  /** Called by the top-up flow. Returns true if the user was locked out. */
  clearLock(userId: string): boolean {
    return this.locked.delete(userId);
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async tick() {
    if (this.running) {
      this.logger.warn('Previous billing tick still running; skipping');
      return;
    }
    this.running = true;
    try {
      await this.billOnlineUsers(new Date());
    } catch (err) {
      this.logger.error(`Billing tick failed: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  async billOnlineUsers(now: Date) {
    const settings = await this.settings.get();
    if (!settings.enabled || settings.amountKobo <= 0) return;
    if (!isWithinWindow(now, settings.windowStart, settings.windowEnd, settings.timezone)) {
      return;
    }

    const periodKey = periodKeyFor(now);
    const amount = settings.amountKobo;
    const periodMs = PERIOD_MS[settings.period];

    const online = await this.prisma.user.findMany({
      where: { role: 'USER', sessions: { some: { disconnectedAt: null } } },
      select: { id: true, name: true },
    });

    // Charged at the start of each period: due if their last debit is at
    // least one full period old (or they've never been charged).
    let due: BillableUser[] = online;
    if (settings.period !== 'MINUTE' && online.length) {
      const last = await this.prisma.transaction.groupBy({
        by: ['userId'],
        where: { type: 'DEBIT', userId: { in: online.map((u) => u.id) } },
        _max: { createdAt: true },
      });
      const lastAt = new Map(last.map((l) => [l.userId, l._max.createdAt]));
      due = online.filter((u) => {
        const t = lastAt.get(u.id);
        return !t || now.getTime() - t.getTime() >= periodMs - SLACK_MS;
      });
    }

    let charged = 0;
    for (let i = 0; i < due.length; i += BATCH_SIZE) {
      const batch = due.slice(i, i + BATCH_SIZE);
      const results = await Promise.allSettled(
        batch.map((u) => this.billUser(u, amount, settings.period === 'MINUTE', periodKey)),
      );
      results.forEach((r, idx) => {
        if (r.status === 'rejected') {
          this.logger.error(
            `Billing ${batch[idx].id} failed: ${(r.reason as Error).message}`,
          );
        } else if (r.value === 'charged') {
          charged++;
        }
      });
    }

    if (online.length) {
      this.logger.log(
        `${periodKey}: ${online.length} online, ${due.length} due, ${charged} charged`,
      );
    }
  }

  private async billUser(
    user: BillableUser,
    amount: number,
    everyMinute: boolean,
    periodKey: string,
  ) {
    const result = await this.charge(user.id, amount, periodKey);

    if (result.status === 'charged') {
      const { balanceKobo, transaction } = result;
      this.gateway.emitToUser(user.id, 'balance:update', {
        balanceKobo,
        transaction,
      });
      this.gateway.emitToAdmins('debit:created', {
        userId: user.id,
        name: user.name,
        amountKobo: transaction.amountKobo,
        balanceAfterKobo: balanceKobo,
        at: transaction.createdAt,
      });
      // Per-minute billing: warn as soon as the next minute can't be covered.
      // Longer periods: they're paid up, so only lock when a charge fails.
      if (everyMinute && balanceKobo < amount) this.lock(user, balanceKobo);
      else this.locked.delete(user.id);
    } else if (result.status === 'insufficient') {
      const { balanceKobo } = await this.prisma.user.findUniqueOrThrow({
        where: { id: user.id },
        select: { balanceKobo: true },
      });
      this.lock(user, balanceKobo);
    }
    return result.status;
  }

  private lock(user: BillableUser, balanceKobo: number) {
    if (this.locked.has(user.id)) return;
    this.locked.add(user.id);
    this.gateway.emitToUser(user.id, 'wallet:locked', { balanceKobo });
    this.gateway.emitToAdmins('wallet:locked', {
      userId: user.id,
      name: user.name,
      balanceKobo,
    });
  }

  /**
   * Atomic debit. The conditional UPDATE (balance >= amount) can never overdraw,
   * and the unique (userId, periodKey) row makes a repeated tick for the same
   * minute roll the whole transaction back.
   */
  private async charge(
    userId: string,
    amount: number,
    periodKey: string,
  ): Promise<ChargeResult> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const { count } = await tx.user.updateMany({
          where: { id: userId, balanceKobo: { gte: amount } },
          data: { balanceKobo: { decrement: amount } },
        });
        if (count === 0) return { status: 'insufficient' } as const;

        const { balanceKobo } = await tx.user.findUniqueOrThrow({
          where: { id: userId },
          select: { balanceKobo: true },
        });
        const transaction = await tx.transaction.create({
          data: {
            userId,
            type: 'DEBIT',
            amountKobo: amount,
            balanceAfterKobo: balanceKobo,
            periodKey,
            description: 'Usage charge',
          },
          select: {
            id: true,
            amountKobo: true,
            balanceAfterKobo: true,
            createdAt: true,
          },
        });
        return { status: 'charged', balanceKobo, transaction } as const;
      });
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') {
        return { status: 'duplicate' };
      }
      throw err;
    }
  }
}
