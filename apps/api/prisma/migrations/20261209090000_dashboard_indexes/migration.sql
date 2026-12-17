-- Dashboard indexes (Task 13). Measured at 100k imports in one org: totals 51-77 ms -> 11-12 ms, recent-5 87 ms -> 0.05 ms.
-- Not CONCURRENTLY: Prisma runs the file in one transaction. A large production table would need these run CONCURRENTLY outside the migration.
-- Rollback (Prisma has no down migrations):
--   DROP INDEX "Import_orgId_createdAt_id_idx";
--   DROP INDEX "Import_orgId_status_createdAt_idx";
--   CREATE INDEX "Import_orgId_status_createdAt_idx" ON "Import"("orgId", "status", "createdAt");

-- Hand-written: Prisma cannot express INCLUDE. It introspects the INCLUDE column as a fourth key column, so schema.prisma
-- declares @@index([orgId, status, createdAt, processedRows], map: "Import_orgId_status_createdAt_idx") to stay drift-free.
-- INCLUDE ("processedRows") makes the dashboard totals (COUNT ... FILTER, SUM("processedRows")) an index-only scan.
DROP INDEX "Import_orgId_status_createdAt_idx";
CREATE INDEX "Import_orgId_status_createdAt_idx" ON "Import"("orgId", "status", "createdAt") INCLUDE ("processedRows");

-- CreateIndex
-- Serves ORDER BY "createdAt" DESC, id DESC for one org: dashboard recent-5 and page 1 of import history.
CREATE INDEX "Import_orgId_createdAt_id_idx" ON "Import"("orgId", "createdAt", "id");
