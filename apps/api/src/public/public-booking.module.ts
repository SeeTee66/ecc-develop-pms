import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { DbModule } from '../db/db.module';
import { EventsModule } from '../events/events.module';
import { PublicBookingController } from './public-booking.controller';
import { PublicBookingService } from './public-booking.service';

@Module({
  imports: [DbModule, AuditModule, EventsModule],
  controllers: [PublicBookingController],
  providers: [PublicBookingService]
})
export class PublicBookingModule {}
