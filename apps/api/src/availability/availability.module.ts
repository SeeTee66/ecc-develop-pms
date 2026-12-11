import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module';
import { RestrictionsModule } from '../restrictions/restrictions.module';
import { AvailabilityController } from './availability.controller';
import { AvailabilityService } from './availability.service';

@Module({
  imports: [DbModule, RestrictionsModule],
  controllers: [AvailabilityController],
  providers: [AvailabilityService],
  exports: [AvailabilityService]
})
export class AvailabilityModule {}
