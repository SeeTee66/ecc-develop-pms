import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AvailabilityModule } from '../availability/availability.module';
import { ConnectorsModule } from '../connectors/connectors.module';
import { DbModule } from '../db/db.module';
import { ReservationModule } from '../reservation/reservation.module';
import { ApiKeyGuard } from './api-key.guard';
import { ApiKeyRateLimiter } from './api-key-rate-limit';
import { IntegrationsController } from './integrations.controller';
import { IntegrationsService } from './integrations.service';
import { PublicApiController } from './public-api.controller';
import { PublicApiService } from './public-api.service';
import { WebhookDeliveryScheduler } from './webhook-scheduler';

@Module({
  imports: [DbModule, AuditModule, ReservationModule, AvailabilityModule, ConnectorsModule],
  controllers: [PublicApiController, IntegrationsController],
  providers: [ApiKeyGuard, ApiKeyRateLimiter, PublicApiService, IntegrationsService, WebhookDeliveryScheduler]
})
export class IntegrationsModule {}
