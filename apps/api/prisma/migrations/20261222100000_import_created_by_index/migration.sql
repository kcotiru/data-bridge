-- P7. Measured at 100k imports per org (400k total), see the batch 3 report for the plans.
-- Not CONCURRENTLY: Prisma runs the file in one transaction, and CREATE INDEX blocks writes to "Import"
-- for the build. On a large production table, run before `migrate deploy`:
--   CREATE INDEX CONCURRENTLY IF NOT EXISTS "Import_createdById_orgId_createdAt_id_idx" ON "Import"("createdById", "orgId", "createdAt", "id");
-- and change the CREATE INDEX below to IF NOT EXISTS for that deploy (or mark the migration applied with
-- `prisma migrate resolve --applied` after running both statements by hand).
-- Rollback (Prisma has no down migrations):
--   DROP INDEX "Import_createdById_orgId_createdAt_id_idx";
--   CREATE INDEX "MappingTemplate_orgId_datasetId_idx" ON "MappingTemplate"("orgId", "datasetId");

-- DropIndex
-- Redundant: "MappingTemplate_datasetId_name_key" (datasetId, name) serves the per-dataset list ordered by name
-- and the (orgId, datasetId) FK cascade, since datasetId alone identifies the dataset.
DROP INDEX "MappingTemplate_orgId_datasetId_idx";

-- CreateIndex
-- History with mine=1: WHERE orgId, createdById, status ORDER BY createdAt DESC, id DESC, and its count.
-- Leads with createdById so it also serves the User FK if user deletion ships.
CREATE INDEX "Import_createdById_orgId_createdAt_id_idx" ON "Import"("createdById", "orgId", "createdAt", "id");
