import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AvailabilityModule } from '../availability/availability.module';
import { DbModule } from '../db/db.module';
import { ReservationModule } from '../reservation/reservation.module';
import { ApiKeyGuard } from './api-key.guard';
import { IntegrationsController } from './integrations.controller';
import { IntegrationsService } from './integrations.service';
import { PublicApiController } from './public-api.controller';
import { PublicApiService } from './public-api.service';

@Module({
  imports: [DbModule, AuditModule, ReservationModule, AvailabilityModule],
  controllers: [PublicApiController, IntegrationsController],
  providers: [ApiKeyGuard, PublicApiService, IntegrationsService]
})
export class IntegrationsModule {}
