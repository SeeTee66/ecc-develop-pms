import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsPaceController } from './analytics-pace.controller';
import { AnalyticsService } from './analytics.service';

@Module({
  imports: [DbModule],
  controllers: [AnalyticsController, AnalyticsPaceController],
  providers: [AnalyticsService]
})
export class AnalyticsModule {}
