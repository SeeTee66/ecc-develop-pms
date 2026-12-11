import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { DbModule } from "../db/db.module";
import { RevenueController } from "./revenue.controller";
import { RevenueService } from "./revenue.service";

@Module({
  imports: [DbModule, AuditModule],
  controllers: [RevenueController],
  providers: [RevenueService]
})
export class RevenueModule {}
