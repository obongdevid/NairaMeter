import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { PresenceModule } from '../presence/presence.module';
import { PaystackWebhookController } from './paystack-webhook.controller';
import { PaystackService } from './paystack.service';
import { WalletController } from './wallet.controller';
import { WalletService } from './wallet.service';

@Module({
  imports: [PresenceModule, BillingModule],
  controllers: [WalletController, PaystackWebhookController],
  providers: [PaystackService, WalletService],
})
export class WalletModule {}
