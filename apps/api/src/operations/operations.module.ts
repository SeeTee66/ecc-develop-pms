import { Module } from "@nestjs/common";
import { DbModule } from "../db/db.module";
import { OperationsController } from "./operations.controller";
import { OperationsReportsService } from "./operations-reports.service";

@Module({
  imports: [DbModule],
  controllers: [OperationsController],
  providers: [OperationsReportsService]
})
export class OperationsModule {}
