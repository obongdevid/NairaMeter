import { BadRequestException, Injectable } from '@nestjs/common';
import { BillingPeriod, BillingSettings } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface SettingsPatch {
  enabled?: unknown;
  amountKobo?: unknown;
  period?: unknown;
  windowStart?: unknown;
  windowEnd?: unknown;
  timezone?: unknown;
}

export const PERIOD_MS: Record<BillingPeriod, number> = {
  MINUTE: 60_000,
  HOUR: 3_600_000,
  DAY: 86_400_000,
};

const MAX_AMOUNT_KOBO = 100_000; // ₦1,000 per period
const PERIODS = Object.keys(PERIOD_MS);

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

/** The single, global set of billing rules that applies to every customer. */
@Injectable()
export class BillingSettingsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Returns the settings row, creating it with defaults on first use. */
  get(): Promise<BillingSettings> {
    return this.prisma.billingSettings.upsert({
      where: { id: 1 },
      update: {},
      create: { id: 1 },
    });
  }

  async update(patch: SettingsPatch): Promise<BillingSettings> {
    const current = await this.get();
    const data: Partial<
      Pick<
        BillingSettings,
        'enabled' | 'amountKobo' | 'period' | 'windowStart' | 'windowEnd' | 'timezone'
      >
    > = {};

    if (patch.enabled !== undefined) {
      if (typeof patch.enabled !== 'boolean') {
        throw new BadRequestException('enabled must be a boolean');
      }
      data.enabled = patch.enabled;
    }
    if (patch.amountKobo !== undefined) {
      const a = patch.amountKobo;
      if (
        typeof a !== 'number' ||
        !Number.isInteger(a) ||
        a < 1 ||
        a > MAX_AMOUNT_KOBO
      ) {
        throw new BadRequestException(
          `amountKobo must be an integer between 1 and ${MAX_AMOUNT_KOBO}`,
        );
      }
      data.amountKobo = a;
    }
    if (patch.period !== undefined) {
      if (typeof patch.period !== 'string' || !PERIODS.includes(patch.period)) {
        throw new BadRequestException(`period must be one of ${PERIODS.join(', ')}`);
      }
      data.period = patch.period as BillingPeriod;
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

    return this.prisma.billingSettings.update({ where: { id: 1 }, data });
  }
}
