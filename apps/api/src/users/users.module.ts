import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { DbModule } from '../db/db.module';
import { EmailsModule } from '../emails/emails.module';
import { PublicInvitesController } from './public-invites.controller';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  imports: [DbModule, AuditModule, EmailsModule],
  controllers: [UsersController, PublicInvitesController],
  providers: [UsersService],
  exports: [UsersService]
})
export class UsersModule {}
