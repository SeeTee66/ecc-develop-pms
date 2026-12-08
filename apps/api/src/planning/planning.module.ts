import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { DbModule } from '../db/db.module';
import { PlanningController } from './planning.controller';
import { PlanningService } from './planning.service';

@Module({
  imports: [DbModule, AuditModule],
  controllers: [PlanningController],
  providers: [PlanningService]
})
export class PlanningModule {}
