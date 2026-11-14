import { Body, Controller, Get, Param, Patch, Query } from '@nestjs/common';
import { Roles } from '../auth/roles.decorator';
import { AdminService } from './admin.service';
import type { BillingPatch } from './admin.service';

@Controller('admin')
@Roles('ADMIN')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('users')
  users() {
    return this.admin.listUsers();
  }

  @Get('users/:id/billing')
  getBilling(@Param('id') id: string) {
    return this.admin.getBilling(id);
  }

  /**
   * Body (all optional): { enabled, rateKobo, windowStart, windowEnd, timezone }
   * Window values are minutes since midnight (e.g. 8:00 = 480); send both as
   * null to bill at any time.
   */
  @Patch('users/:id/billing')
  updateBilling(@Param('id') id: string, @Body() body: BillingPatch) {
    return this.admin.updateBilling(id, body ?? {});
  }

  @Get('transactions')
  transactions(@Query('limit') limit?: string) {
    return this.admin.recentTransactions(limit);
  }
}
