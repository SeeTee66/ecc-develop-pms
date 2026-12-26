import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { DbModule } from '../db/db.module';
import { EmailsModule } from '../emails/emails.module';
import { PortalController } from './portal.controller';
import { MessagesController } from './messages.controller';
import { MessagesService } from './messages.service';
import { PortalService } from './portal.service';
import { RequestsController } from './requests.controller';
import { UpsellsModule } from '../upsells/upsells.module';

@Module({
  imports: [DbModule, AuditModule, EmailsModule, UpsellsModule],
  controllers: [PortalController, RequestsController, MessagesController],
  providers: [PortalService, MessagesService],
  exports: [PortalService]
})
export class PortalModule {}
