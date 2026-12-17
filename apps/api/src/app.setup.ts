import type { INestApplication } from "@nestjs/common";
import cookieParser from "cookie-parser";
import { HttpExceptionFilter } from "./common/http-exception.filter";
import { jsonOnly } from "./common/json-only.middleware";

// Shared by main.ts and the integration test app so both are configured the same way.
export function configureApp(app: INestApplication) {
  app.setGlobalPrefix("api");
  app.use(jsonOnly);
  app.use(cookieParser());
  app.useGlobalFilters(new HttpExceptionFilter());
}
