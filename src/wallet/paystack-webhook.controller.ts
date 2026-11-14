import {
  Controller,
  Headers,
  HttpCode,
  Post,
  Req,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../auth/public.decorator';
import { PaystackService } from './paystack.service';
import { WalletService } from './wallet.service';

@Controller('webhooks')
export class PaystackWebhookController {
  constructor(
    private readonly paystack: PaystackService,
    private readonly wallet: WalletService,
  ) {}

  @Public()
  @Post('paystack')
  @HttpCode(200)
  async handle(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-paystack-signature') signature?: string,
  ) {
    this.paystack.assertValidSignature(req.rawBody, signature);

    const event = req.body as { event?: string; data?: { reference?: string } };
    if (event.event === 'charge.success' && event.data?.reference) {
      // Re-verified against Paystack inside settle(); idempotent on retries.
      await this.wallet.settle(event.data.reference);
    }
    return { received: true };
  }
}
