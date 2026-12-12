import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { acceptUserInviteRequest } from '@resmart/contracts';
import type { UserDto } from '@resmart/contracts';
import { Public } from '../auth/public.decorator';
import { ValidationError } from '../common/errors';
import { UsersService } from './users.service';

/**
 * POST /public/invites/:token/accept — the invitee chooses the password.
 * Public by design (the token is the credential, FR-25-02); the invite carries
 * the identity and role and can be used exactly once.
 */
@Controller('public/invites')
export class PublicInvitesController {
  constructor(private readonly users: UsersService) {}

  @Post(':token/accept')
  @Public()
  @HttpCode(201)
  async accept(@Param('token') token: string, @Body() raw: unknown): Promise<{ user: UserDto }> {
    if (!/^[A-Za-z0-9_-]{20,200}$/.test(token)) {
      throw new ValidationError('token: invalid format');
    }
    const parsed = acceptUserInviteRequest.safeParse(raw);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((i) => i.path.join('.') + ': ' + i.message).join('; '));
    }
    return { user: await this.users.acceptInvite(token, parsed.data.password) };
  }
}
