import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { ConnectorsModule } from '../connectors/connectors.module';
import { DbModule } from '../db/db.module';
import { CHANNEL_MANAGER, createChannelManager } from './channel-manager';
import { ChannelsController } from './channels.controller';
import { ChannelsService } from './channels.service';

@Module({
  imports: [DbModule, AuditModule, ConnectorsModule],
  controllers: [ChannelsController],
  providers: [ChannelsService, { provide: CHANNEL_MANAGER, useFactory: createChannelManager }],
  exports: [ChannelsService]
})
export class ChannelsModule {}
