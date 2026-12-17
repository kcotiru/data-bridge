-- Template names are unique per dataset. Replaces the app-side check-then-insert under a Dataset row lock.
-- Not CONCURRENTLY: Prisma runs the file in one transaction, and MappingTemplate is small (a few rows per dataset).
-- Fails, and changes nothing, if duplicate (datasetId, name) rows already exist; the old create path prevented them.
-- Rollback (Prisma has no down migrations): DROP INDEX "MappingTemplate_datasetId_name_key";

-- CreateIndex
CREATE UNIQUE INDEX "MappingTemplate_datasetId_name_key" ON "MappingTemplate"("datasetId", "name");
