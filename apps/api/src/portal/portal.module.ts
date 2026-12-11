import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { DbModule } from '../db/db.module';
import { PortalController } from './portal.controller';
import { PortalService } from './portal.service';
import { RequestsController } from './requests.controller';

@Module({
  imports: [DbModule, AuditModule],
  controllers: [PortalController, RequestsController],
  providers: [PortalService],
  exports: [PortalService]
})
export class PortalModule {}
