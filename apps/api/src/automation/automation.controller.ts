import { Body, Controller, Get, Param, Patch, Post, Query, Req } from "@nestjs/common";
import type { Request } from "express";
import {
  automationDispatchRequest,
  automationRunStatusSchema,
  automationSimulateRequest,
  createAutomationRuleRequest,
  updateAutomationRuleRequest,
  updateAutomationSettingsRequest
} from "@resmart/contracts";
import type {
  AutomationDispatchResultDto,
  AutomationRuleDto,
  AutomationRunDto,
  AutomationSettingsDto,
  AutomationSimulationDto,
  EventDto
} from "@resmart/contracts";
import { RequirePermission } from "../auth/roles.guard";
import { ValidationError } from "../common/errors";
import { AutomationService } from "./automation.service";

type AuthedRequest = Request & { tenantId?: string; userId?: string };

function invalid(error: { issues: { path: (string | number)[]; message: string }[] }): ValidationError {
  return new ValidationError(error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
}

/** Deterministic automation (T4.1, FR-23): task-creating rules, ledger, kill switch. */
@Controller("automation")
export class AutomationController {
  constructor(private readonly automation: AutomationService) {}

  @Get("rules")
  @RequirePermission("automation.read")
  async listRules(@Req() req: AuthedRequest): Promise<AutomationRuleDto[]> {
    return this.automation.listRules(req.tenantId!);
  }

  @Get("events")
  @RequirePermission("automation.read")
  async listEvents(@Req() req: AuthedRequest): Promise<EventDto[]> {
    return this.automation.listEvents(req.tenantId!);
  }

  @Post("rules")
  @RequirePermission("automation.manage")
  async createRule(@Req() req: AuthedRequest, @Body() raw: unknown): Promise<AutomationRuleDto> {
    const parsed = createAutomationRuleRequest.safeParse(raw);
    if (!parsed.success) throw invalid(parsed.error);
    return this.automation.createRule(req.tenantId!, req.userId, parsed.data);
  }

  @Patch("rules/:id")
  @RequirePermission("automation.manage")
  async updateRule(@Req() req: AuthedRequest, @Param("id") id: string, @Body() raw: unknown): Promise<AutomationRuleDto> {
    const parsed = updateAutomationRuleRequest.safeParse(raw);
    if (!parsed.success) throw invalid(parsed.error);
    return this.automation.setEnabled(req.tenantId!, req.userId, id, parsed.data.enabled);
  }

  @Post("rules/:id/simulate")
  @RequirePermission("automation.read")
  async simulate(@Req() req: AuthedRequest, @Param("id") id: string, @Body() raw: unknown): Promise<AutomationSimulationDto> {
    const parsed = automationSimulateRequest.safeParse(raw);
    if (!parsed.success) throw invalid(parsed.error);
    return this.automation.simulate(req.tenantId!, id, parsed.data.eventId);
  }

  @Get("runs")
  @RequirePermission("automation.read")
  async listRuns(
    @Req() req: AuthedRequest,
    @Query("ruleId") ruleId?: string,
    @Query("status") status?: string
  ): Promise<AutomationRunDto[]> {
    if (!status) return this.automation.listRuns(req.tenantId!, ruleId);
    const parsedStatus = automationRunStatusSchema.safeParse(status);
    if (!parsedStatus.success) throw new ValidationError("status: deve essere executed, skipped, failed o dead");
    return this.automation.listRuns(req.tenantId!, ruleId, parsedStatus.data);
  }

  /** Explicit retry of a failed/dead run, resuming from its checkpoint (FR-23-08). */
  @Post("runs/:id/retry")
  @RequirePermission("automation.run")
  async retryRun(@Req() req: AuthedRequest, @Param("id") id: string): Promise<AutomationRunDto> {
    return this.automation.retryRun(req.tenantId!, req.userId, id);
  }

  @Post("dispatch")
  @RequirePermission("automation.run")
  async dispatch(@Req() req: AuthedRequest, @Body() raw: unknown): Promise<AutomationDispatchResultDto> {
    const parsed = automationDispatchRequest.safeParse(raw ?? {});
    if (!parsed.success) throw invalid(parsed.error);
    return this.automation.dispatch(req.tenantId!, req.userId, parsed.data.eventId);
  }

  @Get("settings")
  @RequirePermission("automation.read")
  async settings(@Req() req: AuthedRequest): Promise<AutomationSettingsDto> {
    return this.automation.settings(req.tenantId!);
  }

  @Patch("settings")
  @RequirePermission("automation.manage")
  async setPaused(@Req() req: AuthedRequest, @Body() raw: unknown): Promise<AutomationSettingsDto> {
    const parsed = updateAutomationSettingsRequest.safeParse(raw);
    if (!parsed.success) throw invalid(parsed.error);
    return this.automation.setPaused(req.tenantId!, req.userId, parsed.data.paused);
  }
}
