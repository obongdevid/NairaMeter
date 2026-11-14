import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { UsersController } from './users.controller';

@Module({ imports: [BillingModule], controllers: [UsersController] })
export class UsersModule {}
