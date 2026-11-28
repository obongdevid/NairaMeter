import { BadRequestException, Injectable } from '@nestjs/common';
import {
  BillingSettingsService,
  SettingsPatch,
} from '../billing/billing-settings.service';
import { PresenceGateway } from '../presence/presence.gateway';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: PresenceGateway,
    private readonly settings: BillingSettingsService,
  ) {}

  async listUsers() {
    const users = await this.prisma.user.findMany({
      where: { role: 'USER' },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        name: true,
        email: true,
        balanceKobo: true,
        _count: { select: { sessions: { where: { disconnectedAt: null } } } },
      },
    });
    // When each customer was last charged, so the dashboard can show their next charge.
    const last = await this.prisma.transaction.groupBy({
      by: ['userId'],
      where: { type: 'DEBIT' },
      _max: { createdAt: true },
    });
    const lastAt = new Map(last.map((l) => [l.userId, l._max.createdAt]));

    return users.map(({ _count, ...u }) => ({
      ...u,
      online: _count.sessions > 0,
      lastDebitAt: lastAt.get(u.id) ?? null,
    }));
  }

  /**
   * All-time revenue across every user. Derived from the ledger (the source of
   * truth), so it survives users going offline and server restarts.
   */
  async revenueStats() {
    const { _sum, _count } = await this.prisma.transaction.aggregate({
      where: { type: 'DEBIT' },
      _sum: { amountKobo: true },
      _count: { _all: true },
    });
    return {
      totalCollectedKobo: _sum.amountKobo ?? 0,
      debitCount: _count._all,
    };
  }

  getSettings() {
    return this.settings.get();
  }

  /** Changes billing for everyone and pushes the new rules to all clients live. */
  async updateSettings(patch: SettingsPatch) {
    const updated = await this.settings.update(patch);
    this.gateway.emitToAll('billing:config', updated);
    return updated;
  }

  /**
   * Ledger activity across all users, newest first, cursor-paginated so the
   * dashboard loads one page at a time instead of the whole table.
   */
  async recentTransactions(limitParam?: string, cursor?: string) {
    const limit = Math.min(Math.max(Number(limitParam) || 30, 1), 200);
    let rows;
    try {
      rows = await this.prisma.transaction.findMany({
        // id breaks ties between rows created in the same instant, so pages
        // never skip or repeat a row.
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1, // one extra row tells us whether another page exists
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        select: {
          id: true,
          type: true,
          amountKobo: true,
          balanceAfterKobo: true,
          createdAt: true,
          user: { select: { id: true, name: true } },
        },
      });
    } catch (err) {
      // P2025: the cursor row no longer exists (e.g. its user was deleted).
      if ((err as { code?: string }).code === 'P2025') {
        throw new BadRequestException('Invalid cursor');
      }
      throw err;
    }
    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    return { items, nextCursor: hasMore ? items[items.length - 1].id : null };
  }
}
