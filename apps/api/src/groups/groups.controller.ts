import { Body, Controller, Get, Param, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import {
  createGroupBlockRequest,
  groupPickupRequest,
  groupRoomingListRequest,
  releaseGroupBlockRequest
} from "@resmart/contracts";
import type { GroupBlockDto, GroupPickupResultDto } from "@resmart/contracts";
import { RequirePermission } from "../auth/roles.guard";
import { ValidationError } from "../common/errors";
import { GroupsService } from "./groups.service";

type AuthedRequest = Request & { tenantId?: string; userId?: string };

function invalid(error: { issues: { path: (string | number)[]; message: string }[] }): ValidationError {
  return new ValidationError(error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
}

/** Group blocks / allotment (T3.7, FR-10-03/04): contract, pickup, rooming list, release. */
@Controller("groups")
export class GroupsController {
  constructor(private readonly groups: GroupsService) {}

  @Get()
  @RequirePermission("groups.read")
  async list(@Req() req: AuthedRequest): Promise<GroupBlockDto[]> {
    return this.groups.list(req.tenantId!);
  }

  @Get(":id")
  @RequirePermission("groups.read")
  async get(@Req() req: AuthedRequest, @Param("id") id: string): Promise<GroupBlockDto> {
    return this.groups.get(req.tenantId!, id);
  }

  @Post()
  @RequirePermission("groups.manage")
  async create(@Req() req: AuthedRequest, @Body() raw: unknown): Promise<GroupBlockDto> {
    const parsed = createGroupBlockRequest.safeParse(raw);
    if (!parsed.success) throw invalid(parsed.error);
    return this.groups.create(req.tenantId!, req.userId, parsed.data);
  }

  @Post(":id/pickup")
  @RequirePermission("groups.pickup")
  async pickup(@Req() req: AuthedRequest, @Param("id") id: string, @Body() raw: unknown): Promise<GroupPickupResultDto> {
    const parsed = groupPickupRequest.safeParse(raw);
    if (!parsed.success) throw invalid(parsed.error);
    return this.groups.pickup(req.tenantId!, req.userId, id, parsed.data);
  }

  @Post(":id/rooming-list")
  @RequirePermission("groups.pickup")
  async roomingList(@Req() req: AuthedRequest, @Param("id") id: string, @Body() raw: unknown): Promise<GroupPickupResultDto> {
    const parsed = groupRoomingListRequest.safeParse(raw);
    if (!parsed.success) throw invalid(parsed.error);
    return this.groups.roomingList(req.tenantId!, req.userId, id, parsed.data);
  }

  @Post(":id/release")
  @RequirePermission("groups.manage")
  async release(@Req() req: AuthedRequest, @Param("id") id: string, @Body() raw: unknown): Promise<GroupBlockDto> {
    const parsed = releaseGroupBlockRequest.safeParse(raw);
    if (!parsed.success) throw invalid(parsed.error);
    return this.groups.release(req.tenantId!, req.userId, id, parsed.data);
  }
}
