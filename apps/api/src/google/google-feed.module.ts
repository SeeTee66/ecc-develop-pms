import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { DbModule } from '../db/db.module';
import { GoogleFeedController, PublicGoogleController } from './google-feed.controller';
import { GoogleFeedService } from './google-feed.service';

@Module({
  imports: [DbModule, AuditModule],
  controllers: [GoogleFeedController, PublicGoogleController],
  providers: [GoogleFeedService],
  exports: [GoogleFeedService]
})
export class GoogleFeedModule {}
