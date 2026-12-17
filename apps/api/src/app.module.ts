import { Module } from "@nestjs/common";
import { AuthModule } from "./auth/auth.module";
import { DashboardModule } from "./dashboard/dashboard.module";
import { DatasetsModule } from "./datasets/datasets.module";
import { HealthController } from "./health.controller";
import { ImportsModule } from "./imports/imports.module";
import { InvitationsModule } from "./invitations/invitations.module";
import { OrgsModule } from "./orgs/orgs.module";
import { PrismaModule } from "./prisma.service";
import { StorageModule } from "./storage/storage.service";
import { TemplatesModule } from "./templates/templates.module";

@Module({
  imports: [PrismaModule, StorageModule, AuthModule, OrgsModule, InvitationsModule, DatasetsModule, ImportsModule, TemplatesModule, DashboardModule],
  controllers: [HealthController],
})
export class AppModule {}
