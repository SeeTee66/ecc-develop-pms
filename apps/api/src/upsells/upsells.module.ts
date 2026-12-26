import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { DbModule } from '../db/db.module';
import { UpsellsController } from './upsells.controller';
import { UpsellsService } from './upsells.service';

@Module({
  imports: [DbModule, AuditModule],
  controllers: [UpsellsController],
  providers: [UpsellsService],
  exports: [UpsellsService]
})
export class UpsellsModule {}
