import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { DbModule } from '../db/db.module';
import { ConnectorsService } from './connectors.service';

@Module({
  imports: [DbModule, AuditModule],
  providers: [ConnectorsService],
  exports: [ConnectorsService]
})
export class ConnectorsModule {}
