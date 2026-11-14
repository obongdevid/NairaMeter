import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PresenceGateway } from '../presence/presence.gateway';
import { PrismaService } from '../prisma/prisma.service';

export interface BillingPatch {
  enabled?: unknown;
  rateKobo?: unknown;
  windowStart?: unknown;
  windowEnd?: unknown;
  timezone?: unknown;
}

const MAX_RATE_KOBO = 100_000; // ₦1,000 / min

const isMinuteOfDay = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 1439;

function isValidTimezone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz) return false;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: PresenceGateway,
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
        billingConfig: true,
        _count: { select: { sessions: { where: { disconnectedAt: null } } } },
      },
    });
    return users.map(({ _count, ...u }) => ({
      ...u,
      online: _count.sessions > 0,
    }));
  }

  async getBilling(userId: string) {
    await this.assertUserExists(userId);
    return this.prisma.billingConfig.upsert({
      where: { userId },
      update: {},
      create: { userId },
    });
  }

  async updateBilling(userId: string, patch: BillingPatch) {
    await this.assertUserExists(userId);
    const current = await this.getBilling(userId);
    const data: {
      enabled?: boolean;
      rateKobo?: number;
      windowStart?: number | null;
      windowEnd?: number | null;
      timezone?: string;
    } = {};

    if (patch.enabled !== undefined) {
      if (typeof patch.enabled !== 'boolean') {
        throw new BadRequestException('enabled must be a boolean');
      }
      data.enabled = patch.enabled;
    }
    if (patch.rateKobo !== undefined) {
      const r = patch.rateKobo;
      if (typeof r !== 'number' || !Number.isInteger(r) || r < 1 || r > MAX_RATE_KOBO) {
        throw new BadRequestException(
          `rateKobo must be an integer between 1 and ${MAX_RATE_KOBO}`,
        );
      }
      data.rateKobo = r;
    }
    if (patch.windowStart !== undefined) {
      if (patch.windowStart !== null && !isMinuteOfDay(patch.windowStart)) {
        throw new BadRequestException('windowStart must be 0-1439 or null');
      }
      data.windowStart = patch.windowStart;
    }
    if (patch.windowEnd !== undefined) {
      if (patch.windowEnd !== null && !isMinuteOfDay(patch.windowEnd)) {
        throw new BadRequestException('windowEnd must be 0-1439 or null');
      }
      data.windowEnd = patch.windowEnd;
    }
    if (patch.timezone !== undefined) {
      if (!isValidTimezone(patch.timezone)) {
        throw new BadRequestException('timezone must be a valid IANA zone');
      }
      data.timezone = patch.timezone;
    }

    // The window is all-or-nothing: both set, or both null (= always bill).
    const start = data.windowStart !== undefined ? data.windowStart : current.windowStart;
    const end = data.windowEnd !== undefined ? data.windowEnd : current.windowEnd;
    if ((start === null) !== (end === null)) {
      throw new BadRequestException('windowStart and windowEnd must be set together');
    }

    const updated = await this.prisma.billingConfig.update({
      where: { userId },
      data,
    });

    this.gateway.emitToUser(userId, 'billing:config', updated);
    this.gateway.emitToAdmins('billing:config-updated', updated);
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

  private async assertUserExists(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true },
    });
    if (!user) throw new NotFoundException('User not found');
  }
}
