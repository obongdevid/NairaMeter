import { Body, Controller, Get, Patch, Query } from '@nestjs/common';
import { Roles } from '../auth/roles.decorator';
import type { SettingsPatch } from '../billing/billing-settings.service';
import { AdminService } from './admin.service';

@Controller('admin')
@Roles('ADMIN')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('users')
  users() {
    return this.admin.listUsers();
  }

  /** Permanent all-time total of usage charges across all users. */
  @Get('stats')
  stats() {
    return this.admin.revenueStats();
  }

  @Get('billing')
  getBilling() {
    return this.admin.getSettings();
  }

  /**
   * Global billing for ALL customers. Body (all optional):
   * { enabled, amountKobo, period: 'MINUTE'|'HOUR'|'DAY', windowStart, windowEnd, timezone }
   * Window values are minutes since midnight (8:00 = 480); send both as null
   * to bill at any time.
   */
  @Patch('billing')
  updateBilling(@Body() body: SettingsPatch) {
    return this.admin.updateSettings(body ?? {});
  }

  @Get('transactions')
  transactions(@Query('limit') limit?: string, @Query('cursor') cursor?: string) {
    return this.admin.recentTransactions(limit, cursor);
  }
}
