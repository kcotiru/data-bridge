# DataBridge

Multi-tenant CSV import platform: upload, map, transform, validate, import in the background, review failed rows.

## Quick start

Requires Node 22, pnpm 12 (`corepack enable`) and Docker.

```bash
cp .env.example .env
pnpm install
docker compose up -d postgres redis minio bucket-init   # infra only
pnpm dev                                                 # api (:4000) + web (:3000)
pnpm --filter @databridge/api dev:worker                 # background worker
```

Health check: <http://localhost:3000/api/health>. Full stack in containers: `docker compose up --build`.

See `docs/agent-context/stack.md` for commands and conventions.
