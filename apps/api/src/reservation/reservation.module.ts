import { Module } from '@nestjs/common';
import { GuestsModule } from '../guests/guests.module';
import { PaymentsModule } from '../payments/payments.module';
import { RestrictionsModule } from '../restrictions/restrictions.module';
import { ReservationController } from './reservation.controller';
import { ReservationService } from './reservation.service';

@Module({
  imports: [GuestsModule, PaymentsModule, RestrictionsModule],
  controllers: [ReservationController],
  providers: [ReservationService],
  exports: [ReservationService]
})
export class ReservationModule {}
