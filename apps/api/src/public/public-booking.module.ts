import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { DbModule } from '../db/db.module';
import { EventsModule } from '../events/events.module';
import { PaymentsModule } from '../payments/payments.module';
import { EmailsModule } from '../emails/emails.module';
import { GuestsModule } from '../guests/guests.module';
import { RestrictionsModule } from '../restrictions/restrictions.module';
import { PublicBookingController } from './public-booking.controller';
import { PublicBookingService } from './public-booking.service';

@Module({
  imports: [DbModule, AuditModule, EventsModule, PaymentsModule, EmailsModule, GuestsModule, RestrictionsModule],
  controllers: [PublicBookingController],
  providers: [PublicBookingService]
})
export class PublicBookingModule {}
