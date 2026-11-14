import { Injectable } from '@nestjs/common';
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

  getSettings() {
    return this.settings.get();
  }

  /** Changes billing for everyone and pushes the new rules to all clients live. */
  async updateSettings(patch: SettingsPatch) {
    const updated = await this.settings.update(patch);
    this.gateway.emitToAll('billing:config', updated);
    return updated;
  }

  /** Recent ledger activity across all users, for the dashboard's first load. */
  recentTransactions(limitParam?: string) {
    const limit = Math.min(Math.max(Number(limitParam) || 100, 1), 500);
    return this.prisma.transaction.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: {
        id: true,
        type: true,
        amountKobo: true,
        balanceAfterKobo: true,
        createdAt: true,
        user: { select: { id: true, name: true } },
      },
    });
  }
}
