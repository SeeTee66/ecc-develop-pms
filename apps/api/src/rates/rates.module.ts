import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { DbModule } from '../db/db.module';
import { RestrictionsModule } from '../restrictions/restrictions.module';
import { RatesController } from './rates.controller';
import { RatesService } from './rates.service';

@Module({
  imports: [DbModule, AuditModule, RestrictionsModule],
  controllers: [RatesController],
  providers: [RatesService]
})
export class RatesModule {}
