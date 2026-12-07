import { Body, Controller, Get, Param, Patch, Post, Req } from '@nestjs/common';
import { createRoomRequest, updateRoomCleaningRequest, updateRoomTechnicalRequest } from '@resmart/contracts';
import type { RoomDto } from '@resmart/contracts';
import type { AuthedRequest } from '../auth/auth.guard';
import { RoomService } from './room.service';

@Controller('rooms')
export class RoomController {
  constructor(private readonly rooms: RoomService) {}

  @Post()
  async create(@Req() req: AuthedRequest, @Body() raw: unknown): Promise<RoomDto> {
    const body = createRoomRequest.parse(raw);
    return this.rooms.create(req.tenantId!, req.userId, body);
  }

  @Get()
  async list(@Req() req: AuthedRequest): Promise<RoomDto[]> {
    return this.rooms.list(req.tenantId!);
  }

  @Get(':id')
  async get(@Req() req: AuthedRequest, @Param('id') id: string): Promise<RoomDto> {
    return this.rooms.get(req.tenantId!, id);
  }

  @Patch(':id/cleaning')
  async updateCleaning(@Req() req: AuthedRequest, @Param('id') id: string, @Body() raw: unknown): Promise<RoomDto> {
    const body = updateRoomCleaningRequest.parse(raw);
    return this.rooms.updateCleaning(req.tenantId!, req.userId, id, body);
  }

  @Patch(':id/technical')
  async updateTechnical(@Req() req: AuthedRequest, @Param('id') id: string, @Body() raw: unknown): Promise<RoomDto> {
    const body = updateRoomTechnicalRequest.parse(raw);
    return this.rooms.updateTechnical(req.tenantId!, req.userId, id, body);
  }
}
