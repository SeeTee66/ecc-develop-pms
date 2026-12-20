import { Module } from '@nestjs/common';
import { TenantController } from './tenant.controller';
import { TenantService } from './tenant.service';
import { TenantBootstrapRateLimiter } from './bootstrap-rate-limit';

@Module({ controllers: [TenantController], providers: [TenantService, TenantBootstrapRateLimiter] })
export class TenantModule {}
