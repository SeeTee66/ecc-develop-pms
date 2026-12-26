import { Body, Controller, Get, Param, Patch, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { createUserInviteRequest, createUserRequest, revokeUserSessionsRequest, updateUserStatusRequest } from '@resmart/contracts';
import type { UserDto, UserInviteCreatedDto, UserInviteDto, UserSessionDto, UserSessionsRevokedDto } from '@resmart/contracts';
import { RequirePermission } from '../auth/roles.guard';
import { ValidationError } from '../common/errors';
import { UsersService } from './users.service';

type AuthedRequest = Request & { tenantId?: string; userId?: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @RequirePermission('users.read')
  async list(@Req() req: AuthedRequest): Promise<UserDto[]> {
    return this.users.list(req.tenantId!);
  }

  @Post()
  @RequirePermission('users.manage')
  async create(@Req() req: AuthedRequest, @Body() raw: unknown): Promise<UserDto> {
    const parsed = createUserRequest.safeParse(raw);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((i) => i.path.join('.') + ': ' + i.message).join('; '));
    }
    return this.users.create(req.tenantId!, req.userId, parsed.data);
  }

  /** Disable / reactivate an account (FR-25-02). A reason is mandatory (audit). */
  @Patch(':id/status')
  @RequirePermission('users.manage')
  async setStatus(@Req() req: AuthedRequest, @Param('id') id: string, @Body() raw: unknown): Promise<UserDto> {
    if (!UUID.test(id)) throw new ValidationError('id: invalid uuid');
    const parsed = updateUserStatusRequest.safeParse(raw);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((i) => i.path.join('.') + ': ' + i.message).join('; '));
    }
    return this.users.setStatus(req.tenantId!, req.userId, id, parsed.data);
  }

  // ── Staff invitations (FR-25-02) ────────────────────────────────────────

  // ── Staff sessions (FR-25-02, NFR-02) ──────────────────────────────────

  /** Sessions of a staff account: who is connected, which session died.
   */
  @Get(':id/sessions')
  @RequirePermission('users.read')
  async listSessions(@Req() req: AuthedRequest, @Param('id') id: string): Promise<UserSessionDto[]> {
    if (!UUID.test(id)) throw new ValidationError('id: invalid uuid');
    return this.users.listSessions(req.tenantId!, id);
  }

  /** Revoke one session of a colleague (or all live ones) without disabling.
   */
  @Post(':id/sessions/revoke')
  @RequirePermission('users.manage')
  async revokeSessions(@Req() req: AuthedRequest, @Param('id') id: string, @Body() raw: unknown): Promise<UserSessionsRevokedDto> {
    if (!UUID.test(id)) throw new ValidationError('id: invalid uuid');
    const parsed = revokeUserSessionsRequest.safeParse(raw);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((i) => i.path.join('.') + ': ' + i.message).join('; '));
    }
    return this.users.revokeSessions(req.tenantId!, req.userId, id, parsed.data);
  }


  @Get('invites')
  @RequirePermission('users.read')
  async listInvites(@Req() req: AuthedRequest): Promise<UserInviteDto[]> {
    return this.users.listInvites(req.tenantId!);
  }

  /** Invite a colleague: identity and role here, password chosen by the invitee. */
  @Post('invites')
  @RequirePermission('users.manage')
  async invite(@Req() req: AuthedRequest, @Body() raw: unknown): Promise<UserInviteCreatedDto> {
    const parsed = createUserInviteRequest.safeParse(raw);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((i) => i.path.join('.') + ': ' + i.message).join('; '));
    }
    return this.users.createInvite(req.tenantId!, req.userId, parsed.data);
  }

  @Patch('invites/:id/revoke')
  @RequirePermission('users.manage')
  async revokeInvite(@Req() req: AuthedRequest, @Param('id') id: string): Promise<UserInviteDto> {
    if (!UUID.test(id)) throw new ValidationError('id: invalid uuid');
    return this.users.revokeInvite(req.tenantId!, req.userId, id);
  }
}
