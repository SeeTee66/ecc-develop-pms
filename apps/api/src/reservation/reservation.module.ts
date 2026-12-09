import { Module } from '@nestjs/common';
import { PaymentsModule } from '../payments/payments.module';
import { ReservationController } from './reservation.controller';
import { ReservationService } from './reservation.service';

@Module({ imports: [PaymentsModule], controllers: [ReservationController], providers: [ReservationService] })
export class ReservationModule {}
