import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { DbModule } from '../db/db.module';
import { MigrationController } from './migration.controller';
import { MigrationService } from './migration.service';

@Module({
  imports: [DbModule, AuditModule],
  controllers: [MigrationController],
  providers: [MigrationService]
})
export class MigrationModule {}
