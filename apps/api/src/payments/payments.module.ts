import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { DbModule } from '../db/db.module';
import { EventsModule } from '../events/events.module';
import { PAYMENT_PROVIDER, createPaymentProvider } from './payment-provider';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';

@Module({
  imports: [DbModule, AuditModule, EventsModule],
  controllers: [PaymentsController],
  providers: [PaymentsService, { provide: PAYMENT_PROVIDER, useFactory: createPaymentProvider }],
  exports: [PaymentsService]
})
export class PaymentsModule {}
