import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { DbModule } from "../db/db.module";
import { AutomationController } from "./automation.controller";
import { AutomationService } from "./automation.service";
import { AutomationRetryScheduler } from "./automation-retry-scheduler";

@Module({
  imports: [DbModule, AuditModule],
  controllers: [AutomationController],
  providers: [AutomationService, AutomationRetryScheduler]
})
export class AutomationModule {}
