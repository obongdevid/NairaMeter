import { Module } from '@nestjs/common';
import { PresenceModule } from '../presence/presence.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';

@Module({
  imports: [PresenceModule],
  controllers: [AdminController],
  providers: [AdminService],
})
export class AdminModule {}
