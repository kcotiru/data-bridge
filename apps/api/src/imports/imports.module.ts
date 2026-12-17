import { Module } from "@nestjs/common";
import { ImportQueue } from "../queue/import-queue";
import { ImportsController } from "./imports.controller";
import { ImportsService } from "./imports.service";

@Module({ controllers: [ImportsController], providers: [ImportsService, ImportQueue] })
export class ImportsModule {}
