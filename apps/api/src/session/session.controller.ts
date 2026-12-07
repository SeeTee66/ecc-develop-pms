import { Controller, Get, Req } from '@nestjs/common';
import type { MeDto } from '@resmart/contracts';
import { SessionService } from './session.service';
import { RequirePermission } from '../auth/roles.guard';
import type { AuthedRequest } from '../auth/auth.guard';

/** GET /me — the authenticated session (user + tenant + business date). */
@Controller('me')
export class SessionController {
  constructor(private readonly sessions: SessionService) {}

  @Get()
  @RequirePermission('me.get')
  async me(@Req() req: AuthedRequest): Promise<MeDto> {
    return this.sessions.me(req.tenantId!, req.userId!);
  }
}
