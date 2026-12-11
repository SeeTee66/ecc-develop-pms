import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { DbModule } from "../db/db.module";
import { EventsModule } from "../events/events.module";
import { GuestsModule } from "../guests/guests.module";
import { GroupsController } from "./groups.controller";
import { GroupsService } from "./groups.service";

@Module({
  imports: [DbModule, AuditModule, EventsModule, GuestsModule],
  controllers: [GroupsController],
  providers: [GroupsService]
})
export class GroupsModule {}
