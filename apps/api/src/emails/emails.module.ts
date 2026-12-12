import { Module } from '@nestjs/common';
import { ConnectorsModule } from '../connectors/connectors.module';
import { DbModule } from '../db/db.module';
import { createEmailProvider, EMAIL_PROVIDER } from './email-provider';
import { EmailsController } from './emails.controller';
import { EmailsService } from './emails.service';

@Module({
  imports: [DbModule, ConnectorsModule],
  controllers: [EmailsController],
  providers: [EmailsService, { provide: EMAIL_PROVIDER, useFactory: createEmailProvider }],
  exports: [EmailsService]
})
export class EmailsModule {}
