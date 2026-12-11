import { Body, Controller, Get, Param, Patch, Post, Query, Req } from "@nestjs/common";
import type { Request } from "express";
import { generateRevenueSuggestionsRequest, isoDate } from "@resmart/contracts";
import type { RevenueSuggestionDto } from "@resmart/contracts";
import { RequirePermission } from "../auth/roles.guard";
import { ValidationError } from "../common/errors";
import { RevenueService } from "./revenue.service";

type AuthedRequest = Request & { tenantId?: string; userId?: string };

/** Assisted RMS (T3.8): generate and dismiss advice. No endpoint applies it. */
@Controller("revenue")
export class RevenueController {
  constructor(private readonly revenue: RevenueService) {}

  @Get("suggestions")
  @RequirePermission("revenue.read")
  async list(
    @Req() req: AuthedRequest,
    @Query("from") from?: string,
    @Query("to") to?: string,
    @Query("status") status?: string
  ): Promise<RevenueSuggestionDto[]> {
    if (!from || !isoDate.safeParse(from).success) throw new ValidationError("from must be YYYY-MM-DD");
    if (!to || !isoDate.safeParse(to).success) throw new ValidationError("to must be YYYY-MM-DD");
    if (to <= from) throw new ValidationError("to must be after from");
    if (status && !["open", "dismissed", "all"].includes(status)) throw new ValidationError("status must be open, dismissed or all");
    return this.revenue.list(req.tenantId!, from, to, (status as "open" | "dismissed" | "all") ?? "open");
  }

  @Post("suggestions")
  @RequirePermission("revenue.read")
  async generate(@Req() req: AuthedRequest, @Body() raw: unknown): Promise<RevenueSuggestionDto[]> {
    const parsed = generateRevenueSuggestionsRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
    return this.revenue.generate(req.tenantId!, req.userId, parsed.data.from, parsed.data.to);
  }

  @Patch("suggestions/:id/dismiss")
  @RequirePermission("revenue.dismiss")
  async dismiss(@Req() req: AuthedRequest, @Param("id") id: string): Promise<RevenueSuggestionDto> {
    return this.revenue.dismiss(req.tenantId!, req.userId, id);
  }
}
