import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { DbModule } from '../db/db.module';
import { CalendarController } from './calendar.controller';
import { CalendarService } from './calendar.service';

@Module({
  imports: [DbModule, AuditModule],
  controllers: [CalendarController],
  providers: [CalendarService]
})
export class CalendarModule {}
