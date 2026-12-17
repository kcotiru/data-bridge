import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { ThrottlerModule } from "@nestjs/throttler";
import { config } from "../config";
import { AuthController } from "./auth.controller";
import { AuthService } from "./auth.service";
import { SessionGuard } from "./session.guard";

@Module({
  // ThrottlerGuard is applied per route (auth.controller.ts). "default" is per route and re-keyed
  // there per email or user; "ip" keeps the req.ip tracker and drops the handler from its key, so
  // login and register share one ceiling.
  imports: [
    ThrottlerModule.forRoot([
      { name: "default", ttl: 60_000, limit: () => config.authRateLimit },
      {
        name: "ip",
        ttl: 60_000,
        limit: () => config.authIpRateLimit,
        generateKey: (_ctx, tracker, name) => `${name}-${tracker}`,
      },
    ]),
  ],
  controllers: [AuthController],
  providers: [AuthService, { provide: APP_GUARD, useClass: SessionGuard }],
})
export class AuthModule {}
