import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { DbModule } from '../db/db.module';
import { IcalController } from './ical.controller';
import { IcalService } from './ical.service';
import { PublicIcalController } from './public-ical.controller';

@Module({
  imports: [DbModule, AuditModule],
  controllers: [IcalController, PublicIcalController],
  providers: [IcalService],
  exports: [IcalService]
})
export class IcalModule {}
