import { Module } from '@nestjs/common';
import { CloseController } from './close.controller';
import { CloseService } from './close.service';
import { AuditModule } from '../audit/audit.module';
import { EventsModule } from '../events/events.module';

@Module({
  imports: [AuditModule, EventsModule],
  controllers: [CloseController],
  providers: [CloseService],
  exports: [CloseService]
})
export class CloseModule {}
