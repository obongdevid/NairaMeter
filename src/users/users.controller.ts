import { Controller, Get, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CurrentUser } from '../auth/current-user.decorator';
import { Public } from '../auth/public.decorator';
import type { AuthUser } from '../auth/auth.types';
import { BillingSettingsService } from '../billing/billing-settings.service';
import { PrismaService } from '../prisma/prisma.service';

@Controller()
export class UsersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly settings: BillingSettingsService,
  ) {}

  /** The current user, their balance and the global billing rules. */
  @Get('me')
  async me(@CurrentUser() user: AuthUser) {
    const [profile, billing] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({
        where: { id: user.id },
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          balanceKobo: true,
        },
      }),
      this.settings.get(),
    ]);
    return { ...profile, billing };
  }

  /** DEV ONLY: lists seeded users so the frontend can offer an "act as" switcher. */
  @Public()
  @Get('dev/users')
  async devUsers() {
    if (this.config.get('NODE_ENV') === 'production') {
      throw new NotFoundException();
    }
    return this.prisma.user.findMany({
      select: { id: true, email: true, name: true, role: true },
      orderBy: { createdAt: 'asc' },
    });
  }
}
