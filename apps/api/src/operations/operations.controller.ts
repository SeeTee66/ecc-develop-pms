import { Controller, Get, Query, Req } from "@nestjs/common";
import type { Request } from "express";
import { isoDate } from "@resmart/contracts";
import type { OperationsReportDto } from "@resmart/contracts";
import { RequirePermission } from "../auth/roles.guard";
import { ValidationError } from "../common/errors";
import { OperationsReportsService } from "./operations-reports.service";

type AuthedRequest = Request & { tenantId?: string };

/** Operational reports (T3.9, FR-17/22). */
@Controller("operations")
export class OperationsController {
  constructor(private readonly reports: OperationsReportsService) {}

  @Get("reports")
  @RequirePermission("reports.operations")
  async report(
    @Req() req: AuthedRequest,
    @Query("from") from?: string,
    @Query("to") to?: string
  ): Promise<OperationsReportDto> {
    if (!from || !isoDate.safeParse(from).success) throw new ValidationError("from must be YYYY-MM-DD");
    if (!to || !isoDate.safeParse(to).success) throw new ValidationError("to must be YYYY-MM-DD");
    if (to <= from) throw new ValidationError("to must be after from");
    return this.reports.report(req.tenantId!, from, to);
  }
}
