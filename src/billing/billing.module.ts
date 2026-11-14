import { Module } from '@nestjs/common';
import { PresenceModule } from '../presence/presence.module';
import { BillingSettingsService } from './billing-settings.service';
import { BillingService } from './billing.service';

@Module({
  imports: [PresenceModule],
  providers: [BillingService, BillingSettingsService],
  exports: [BillingService, BillingSettingsService],
})
export class BillingModule {}
