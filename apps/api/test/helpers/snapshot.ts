import type { PrismaService } from "../../src/prisma.service";

const hash = (from: string) => `SELECT coalesce(md5(string_agg(x::text, '|' ORDER BY x::text)), '') AS h FROM ${from}`;

// One content hash per table, so an in-place UPDATE shows up as well as an insert or delete.
// Session is left out: every authenticated request may legitimately slide or touch it.
export async function contentHashes(prisma: PrismaService): Promise<Record<string, string>> {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename NOT IN ('_prisma_migrations', 'Session') ORDER BY tablename`;
  const out: Record<string, string> = {};
  for (const { tablename } of tables) {
    const [row] = await prisma.$queryRawUnsafe<{ h: string }[]>(hash(`"${tablename}" x`));
    out[tablename] = row.h;
  }
  return out;
}

// Same hash, limited to the rows that belong to one org (every org-owned table).
const SCOPED: Record<string, string> = {
  Organization: `"Organization" x WHERE x.id = $1`,
  AuditEvent: `"AuditEvent" x WHERE x."orgId" = $1`,
  Membership: `"Membership" x WHERE x."orgId" = $1`,
  Invitation: `"Invitation" x WHERE x."orgId" = $1`,
  Dataset: `"Dataset" x WHERE x."orgId" = $1`,
  DatasetField: `"DatasetField" x WHERE x."datasetId" IN (SELECT id FROM "Dataset" WHERE "orgId" = $1)`,
  Record: `"Record" x WHERE x."orgId" = $1`,
  RecordUniqueValue: `"RecordUniqueValue" x WHERE x."datasetId" IN (SELECT id FROM "Dataset" WHERE "orgId" = $1)`,
  MappingTemplate: `"MappingTemplate" x WHERE x."orgId" = $1`,
  Import: `"Import" x WHERE x."orgId" = $1`,
  ImportRowError: `"ImportRowError" x WHERE x."importId" IN (SELECT id FROM "Import" WHERE "orgId" = $1)`,
};
export async function orgHashes(prisma: PrismaService, orgId: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [name, from] of Object.entries(SCOPED)) {
    const [row] = await prisma.$queryRawUnsafe<{ h: string }[]>(hash(from), orgId);
    out[name] = row.h;
  }
  return out;
}
