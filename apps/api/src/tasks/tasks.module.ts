import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { DbModule } from '../db/db.module';
import { TasksController } from './tasks.controller';
import { TasksService } from './tasks.service';

@Module({
  imports: [DbModule, AuditModule],
  controllers: [TasksController],
  providers: [TasksService],
  exports: [TasksService]
})
export class TaskModule {}
