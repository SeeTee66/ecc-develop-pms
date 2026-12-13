import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthController } from './auth.controller';
import { MfaService } from './mfa.service';
import { MfaController } from './mfa.controller';
import { AuthGuard } from './auth.guard';
import { RolesGuard } from './roles.guard';
import { LoginRateLimiter } from './login-rate-limit';

/**
 * AuthModule — global guards run in provider order:
 * 1. AuthGuard: valid user token → tenantId/userId/role on the request (drives RLS GUC).
 * 2. RolesGuard: permission model per operation (spec §2.2), fail-closed on unknown keys.
 */
@Module({
  controllers: [AuthController, MfaController],
  providers: [MfaService, 
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    LoginRateLimiter
  ]
})
export class AuthModule {}
