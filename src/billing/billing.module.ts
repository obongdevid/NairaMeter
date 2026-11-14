import { Module } from '@nestjs/common';
import { PresenceModule } from '../presence/presence.module';
import { BillingService } from './billing.service';

@Module({
  imports: [PresenceModule],
  providers: [BillingService],
  exports: [BillingService],
})
export class BillingModule {}
