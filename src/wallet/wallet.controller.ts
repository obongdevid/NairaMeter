import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  Query,
} from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { WalletService } from './wallet.service';

@Controller('wallet')
export class WalletController {
  constructor(private readonly wallet: WalletService) {}

  /** Start a top-up. Redirect the browser to the returned authorizationUrl. */
  @Post('topup')
  topup(@CurrentUser() user: AuthUser, @Body() body: { amountKobo?: unknown }) {
    return this.wallet.initTopup(user.id, body?.amountKobo);
  }

  /**
   * Frontend calls this from the Paystack callback page with ?reference=...
   * Needed locally, where Paystack's webhook can't reach localhost.
   */
  @Get('verify')
  verify(@CurrentUser() user: AuthUser, @Query('reference') reference?: string) {
    if (!reference) throw new BadRequestException('reference is required');
    return this.wallet.settle(reference, user.id);
  }
}
