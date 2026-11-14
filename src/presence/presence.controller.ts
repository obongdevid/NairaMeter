import { Controller, Get } from '@nestjs/common';
import { Roles } from '../auth/roles.decorator';
import { PresenceService } from './presence.service';

@Controller('admin')
@Roles('ADMIN')
export class PresenceController {
  constructor(private readonly presence: PresenceService) {}

  /** Initial snapshot for the admin dashboard; live changes arrive over the socket. */
  @Get('online')
  online() {
    return this.presence.listOnline();
  }
}
