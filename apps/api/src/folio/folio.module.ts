import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { DbModule } from '../db/db.module';
import { FolioController } from './folio.controller';
import { FolioService } from './folio.service';

@Module({
  imports: [DbModule, AuditModule],
  controllers: [FolioController],
  providers: [FolioService]
})
export class FolioModule {}
