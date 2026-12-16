import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module';
import { DbModule } from './db/db.module';
import { AuditModule } from './audit/audit.module';
import { TenantModule } from './tenant/tenant.module';
import { RoomModule } from './room/room.module';
import { ReservationModule } from './reservation/reservation.module';
import { StayModule } from './stay/stay.module';
import { AvailabilityModule } from './availability/availability.module';
import { CloseModule } from './close/close.module';
import { RatesModule } from './rates/rates.module';
import { PlanningModule } from './planning/planning.module';
import { FolioModule } from './folio/folio.module';
import { TaskModule } from './tasks/tasks.module';
import { MaintenanceModule } from './maintenance/maintenance.module';
import { PublicBookingModule } from './public/public-booking.module';
import { PaymentsModule } from './payments/payments.module';
import { ChannelsModule } from './channels/channels.module';
import { IcalModule } from './ical/ical.module';
import { GoogleFeedModule } from './google/google-feed.module';
import { ReportsModule } from './reports/reports.module';
import { AnalyticsModule } from './analytics/analytics.module';
import { EmailsModule } from './emails/emails.module';
import { GuestsModule } from './guests/guests.module';
import { PortalModule } from './portal/portal.module';
import { AiModule } from './ai/ai.module';
import { UpsellsModule } from "./upsells/upsells.module";
import { OrganizationsModule } from "./organizations/organizations.module";
import { GroupsModule } from "./groups/groups.module";
import { RevenueModule } from "./revenue/revenue.module";
import { OperationsModule } from "./operations/operations.module";
import { AutomationModule } from "./automation/automation.module";
import { IntegrationsModule } from "./integrations/integrations.module";
import { RestrictionsModule } from './restrictions/restrictions.module';
import { CalendarModule } from './calendar/calendar.module';
import { SessionModule } from './session/session.module';
import { EventsModule } from './events/events.module';
import { MigrationModule } from './migration/migration.module';
import { UsersModule } from './users/users.module';

@Module({
  imports: [AuthModule, DbModule, AuditModule, EventsModule, TenantModule, SessionModule, RoomModule, ReservationModule, StayModule, AvailabilityModule, CloseModule, RatesModule, PlanningModule, FolioModule, TaskModule, MaintenanceModule, PublicBookingModule, PaymentsModule, ChannelsModule,
    IcalModule,
    GoogleFeedModule, ReportsModule, AnalyticsModule, EmailsModule, GuestsModule, PortalModule, AiModule, UpsellsModule, GroupsModule, RevenueModule, OperationsModule, AutomationModule, IntegrationsModule, RestrictionsModule, CalendarModule, OrganizationsModule, MigrationModule, UsersModule]
})
export class AppModule {}
