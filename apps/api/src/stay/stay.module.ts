import { Module } from '@nestjs/common';
import { TaskModule } from '../tasks/tasks.module';
import { StayController } from './stay.controller';
import { StayService } from './stay.service';

@Module({ imports: [TaskModule], controllers: [StayController], providers: [StayService] })
export class StayModule {}
