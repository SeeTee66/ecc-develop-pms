import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { DbModule } from '../db/db.module';
import { EmailsModule } from '../emails/emails.module';
import { PortalController } from './portal.controller';
import { MessagesController } from './messages.controller';
import { MessagesService } from './messages.service';
import { PortalService } from './portal.service';
import { RequestsController } from './requests.controller';

@Module({
  imports: [DbModule, AuditModule, EmailsModule],
  controllers: [PortalController, RequestsController, MessagesController],
  providers: [PortalService, MessagesService],
  exports: [PortalService]
})
export class PortalModule {}
