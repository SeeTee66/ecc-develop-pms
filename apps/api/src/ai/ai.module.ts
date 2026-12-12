import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { ConnectorsModule } from '../connectors/connectors.module';
import { DbModule } from '../db/db.module';
import { AI_PROVIDER, createAiProvider } from './ai-provider';
import { AiController } from './ai.controller';
import { AiService } from './ai.service';

@Module({
  imports: [DbModule, AuditModule, ConnectorsModule],
  controllers: [AiController],
  providers: [AiService, { provide: AI_PROVIDER, useFactory: createAiProvider }],
  exports: [AiService]
})
export class AiModule {}
