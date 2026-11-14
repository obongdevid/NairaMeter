import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { BillingService } from '../billing/billing.service';
import { allowedOrigins } from '../common/cors';
import { PresenceGateway } from '../presence/presence.gateway';
import { PrismaService } from '../prisma/prisma.service';
import { PaystackService } from './paystack.service';

export const MIN_TOPUP_KOBO = 5_000; // ₦50
export const MAX_TOPUP_KOBO = 100_000_000; // ₦1,000,000

export type SettleResult =
  | { status: 'credited'; balanceKobo: number }
  | { status: 'already_credited' }
  | { status: 'not_successful'; paystackStatus: string };

@Injectable()
export class WalletService {
  private readonly logger = new Logger(WalletService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly paystack: PaystackService,
    private readonly billing: BillingService,
    private readonly gateway: PresenceGateway,
    private readonly config: ConfigService,
  ) {}

  async initTopup(userId: string, amountKobo: unknown) {
    if (
      typeof amountKobo !== 'number' ||
      !Number.isInteger(amountKobo) ||
      amountKobo < MIN_TOPUP_KOBO ||
      amountKobo > MAX_TOPUP_KOBO
    ) {
      throw new BadRequestException(
        `amountKobo must be an integer between ${MIN_TOPUP_KOBO} and ${MAX_TOPUP_KOBO}`,
      );
    }
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true },
    });
    const reference = `nm_${randomUUID()}`;
    // FRONTEND_URL may list several origins; the first is where Paystack returns users.
    const frontend = allowedOrigins()[0];

    const { authorizationUrl } = await this.paystack.initialize({
      email: user.email,
      amountKobo,
      reference,
      callbackUrl: `${frontend}/wallet/callback`,
      userId,
    });
    return { authorizationUrl, reference };
  }

  /**
   * Verifies a payment with Paystack and credits the wallet exactly once.
   * Safe to call from both the webhook and the frontend callback.
   * If `expectedUserId` is given, the payment must belong to that user.
   */
  async settle(reference: string, expectedUserId?: string): Promise<SettleResult> {
    const data = await this.paystack.verify(reference);

    if (data.status !== 'success') {
      return { status: 'not_successful', paystackStatus: data.status };
    }
    const userId = data.metadata?.userId;
    if (!userId || data.currency !== 'NGN' || !(data.amount > 0)) {
      throw new BadRequestException('Unrecognised payment');
    }
    if (expectedUserId && expectedUserId !== userId) {
      throw new ForbiddenException('Payment belongs to another user');
    }

    const credit = await this.credit(userId, data.amount, reference);
    if (!credit) return { status: 'already_credited' };

    const { balanceKobo, transaction } = credit;
    this.gateway.emitToUser(userId, 'balance:update', { balanceKobo, transaction });
    if (this.billing.clearLock(userId)) {
      this.gateway.emitToUser(userId, 'wallet:unlocked', { balanceKobo });
    }
    this.gateway.emitToAdmins('topup:created', {
      userId,
      amountKobo: data.amount,
      balanceAfterKobo: balanceKobo,
      at: transaction.createdAt,
    });
    this.logger.log(`Credited ${data.amount} kobo to ${userId} (${reference})`);
    return { status: 'credited', balanceKobo };
  }

  /** Returns null if this reference was already credited. */
  private async credit(userId: string, amountKobo: number, reference: string) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const { balanceKobo } = await tx.user.update({
          where: { id: userId },
          data: { balanceKobo: { increment: amountKobo } },
          select: { balanceKobo: true },
        });
        // Unique `reference` => a retry throws P2002 and rolls back the increment.
        const transaction = await tx.transaction.create({
          data: {
            userId,
            type: 'TOPUP',
            amountKobo,
            balanceAfterKobo: balanceKobo,
            reference,
            description: 'Wallet top-up (Paystack)',
          },
          select: {
            id: true,
            type: true,
            amountKobo: true,
            balanceAfterKobo: true,
            createdAt: true,
          },
        });
        return { balanceKobo, transaction };
      });
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') return null;
      throw err;
    }
  }
}
