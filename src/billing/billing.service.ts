import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PresenceGateway } from '../presence/presence.gateway';
import { PrismaService } from '../prisma/prisma.service';
import { isWithinWindow, periodKeyFor } from './billing-window';

const DEFAULT_RATE_KOBO = 100; // ₦1
const BATCH_SIZE = 4; // keep below the DB pool size (5)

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
    const periodKey = periodKeyFor(now);

    const candidates = await this.prisma.user.findMany({
      where: {
        role: 'USER',
        sessions: { some: { disconnectedAt: null } },
      },
      select: { id: true, name: true, billingConfig: true },
    });

    // Users with no config row fall back to defaults (enabled, ₦1/min, always).
    const due = candidates
      .map((u) => ({
        user: { id: u.id, name: u.name },
        rate: u.billingConfig?.rateKobo ?? DEFAULT_RATE_KOBO,
        enabled: u.billingConfig?.enabled ?? true,
        inWindow: isWithinWindow(
          now,
          u.billingConfig?.windowStart ?? null,
          u.billingConfig?.windowEnd ?? null,
          u.billingConfig?.timezone ?? 'Africa/Lagos',
        ),
      }))
      .filter((c) => c.enabled && c.inWindow && c.rate > 0);

    let charged = 0;
    for (let i = 0; i < due.length; i += BATCH_SIZE) {
      const batch = due.slice(i, i + BATCH_SIZE);
      const results = await Promise.allSettled(
        batch.map((c) => this.billUser(c.user, c.rate, periodKey)),
      );
      results.forEach((r, idx) => {
        if (r.status === 'rejected') {
          this.logger.error(
            `Billing ${batch[idx].user.id} failed: ${(r.reason as Error).message}`,
          );
        } else if (r.value === 'charged') {
          charged++;
        }
      });
    }

    if (candidates.length) {
      this.logger.log(
        `${periodKey}: ${candidates.length} online, ${due.length} billable, ${charged} charged`,
      );
    }
  }

  private async billUser(user: BillableUser, rate: number, periodKey: string) {
    const result = await this.charge(user.id, rate, periodKey);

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
      // Can't afford the next minute => lock out now.
      if (balanceKobo < rate) this.lock(user, balanceKobo);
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
   * Atomic debit. The conditional UPDATE (balance >= rate) can never overdraw,
   * and the unique (userId, periodKey) row makes a repeated tick for the same
   * minute roll the whole transaction back.
   */
  private async charge(
    userId: string,
    rate: number,
    periodKey: string,
  ): Promise<ChargeResult> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const { count } = await tx.user.updateMany({
          where: { id: userId, balanceKobo: { gte: rate } },
          data: { balanceKobo: { decrement: rate } },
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
            amountKobo: rate,
            balanceAfterKobo: balanceKobo,
            periodKey,
            description: 'Per-minute usage',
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
