# Stack and conventions

Design: `docs/superpowers/specs/2026-12-08-databridge-mvp-design.md`. Visual rules: `docs/agent-context/design-system.md`. Performance: `docs/agent-context/perf-budget.md`.

## Installed versions (pnpm workspace, `pnpm-lock.yaml` is authoritative)

Runtime: Node 22.23, pnpm 12.26.0 (pinned in root `packageManager`, resolved by corepack), Docker 29 + Compose v2.

| Area | Package | Version |
|---|---|---|
| web | next | 16.5.1 |
| web | react / react-dom | 19.3.1 |
| web | tailwindcss, @tailwindcss/postcss | 4.3.5 (CSS-first, no tailwind.config) |
| web | shadcn CLI / style | 4.24.1, base-nova, base color neutral (`components.json`) |
| web | @base-ui/react, lucide-react | 1.9.0 / 1.88.0 (from shadcn) |
| web | @tanstack/react-query | 5.108.6 |
| web | react-hook-form, zod, @hookform/resolvers | 7.93.0, 4.6.7, 7.0.12 |
| web | @playwright/test | 1.65.2 |
| web | eslint, typescript | 10.16.0, 5.9.3 |
| api | @nestjs/core, common, platform-express, testing | 12.6.3 |
| api | @nestjs/cli | 12.0.15 |
| api | @nestjs/throttler | 6.8.0 |
| api | prisma, @prisma/client, @prisma/adapter-pg | 7.10.1 (do not use the 8.0 RC) |
| api | pg | 8.23.1 |
| api | bullmq, ioredis | 6.7.13, 6.1.1 |
| api | @aws-sdk/client-s3, @aws-sdk/lib-storage | 3.1186.0 |
| api | csv-parse, csv-stringify, argon2 | 7.0.3, 6.9.0, 0.45.2 |
| api | vitest, unplugin-swc, @swc/core, supertest | 5.1.2, 2.0.0, 1.16.30, 7.3.2 |
| api | typescript, eslint, typescript-eslint | 5.9.3, 10.16.0, 8.74.0 |
| infra | postgres, redis | 18-alpine, 8-alpine |
| infra | minio | `cgr.dev/chainguard/minio` (entrypoint `/usr/bin/minio`, no shell); bucket created by `amazon/aws-cli` one-shot |

Not installed on purpose: nestjs-zod (no Nest 12 peer; validate with a small zod pipe), @nestjs/config (env is read from `process.env`), @nestjs/bullmq (plain BullMQ).

## Commands (run from the repo root)

| Task | Command |
|---|---|
| Install | `pnpm install` |
| Env | `cp .env.example .env` (gitignored; `apps/api/src/env.ts` and `prisma.config.ts` load it for local runs) |
| Infra up (day-to-day) | `docker compose up -d postgres redis minio bucket-init` |
| Test infra (separate DB `databridge_test` on :5434, bucket `databridge-test`, Redis db 1) | `docker compose --profile test up -d postgres-test redis minio bucket-init` |
| Full stack in containers | `docker compose up --build` |
| Infra down | `docker compose down` (add `-v` to drop data) |
| Dev (api + web) | `pnpm dev`; worker: `pnpm --filter @databridge/api dev:worker` |
| Build | `pnpm build` |
| Lint / typecheck / unit tests | `pnpm lint`, `pnpm typecheck`, `pnpm test` |
| Prisma generate | `pnpm --filter @databridge/api db:generate` (also run by build, typecheck and test) |
| DB migrate (dev / deploy) | `pnpm --filter @databridge/api db:migrate`, `pnpm --filter @databridge/api db:deploy` |

Host ports: Postgres 5433, Redis 6380, MinIO 9000 (console 9001), API 4000, web 3000. Postgres and Redis use 5433 and 6380 so they do not collide with local installs on the defaults.

## Conventions

- Layout: `apps/api` (Nest; `src/main.ts` HTTP, `src/worker.ts` BullMQ worker on queue `imports`, both boot `AppModule`), `apps/web` (Next.js App Router with `src/`). Pure pipeline code will live in `apps/api/src/pipeline` (no Nest imports). No shared package.
- API: global prefix `api`; `GET /api/health` runs `SELECT 1` through Prisma. Prisma client is generated into `apps/api/src/generated/prisma` (gitignored) with the `prisma-client` generator and the `@prisma/adapter-pg` driver adapter; connection URL is in `prisma.config.ts`, not the schema.
- Web: `/api/*` is rewritten to `API_URL` (default `http://localhost:4000`; baked in at build time, so Docker passes it as a build arg). The browser only talks to Next, except the CSV upload, which `api(..., { direct: true })` posts straight to `NEXT_PUBLIC_API_ORIGIN` (default `http://localhost:4000`, also baked in at build time) because Next caps the bodies it proxies.
- Naming: files kebab-case, `*.controller.ts`, `*.service.ts`, `*.module.ts`; React components PascalCase in kebab-case files.
- Styling: Tailwind v4 plus stock shadcn components per `design-system.md`. Add components with `pnpm dlx shadcn@latest add <name>` in `apps/web`.
- Validation: zod everywhere (forms via react-hook-form + @hookform/resolvers; API via a small zod pipe).
- Tests: API unit tests colocated as `*.spec.ts` next to the source; integration and API (Supertest) tests in `apps/api/test/`; Playwright in `apps/web/e2e/`. Test code reads connection details from env vars (`TEST_DATABASE_URL`, `TEST_REDIS_URL`, `TEST_S3_BUCKET`, ...), never hardcoded.
- Agents never commit; leave changes in the working tree.
