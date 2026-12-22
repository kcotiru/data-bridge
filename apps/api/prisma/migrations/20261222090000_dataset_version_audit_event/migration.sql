-- Batch 2: C1 Dataset.version (optimistic concurrency) and C4 AuditEvent.
-- Additive only. ADD COLUMN with a constant default is metadata-only on Postgres 11+ (no table rewrite);
-- it takes a brief ACCESS EXCLUSIVE lock on "Dataset". The FKs on the new, empty table validate instantly
-- and briefly lock "Organization" and "User" against writes (SHARE ROW EXCLUSIVE).
-- Rollback (Prisma has no down migrations); drops the audit rows and the version counters:
--   DROP TABLE "AuditEvent";
--   ALTER TABLE "Dataset" DROP COLUMN "version";

-- AlterTable
ALTER TABLE "Dataset" ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "AuditEvent" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "targetType" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "meta" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AuditEvent_orgId_createdAt_idx" ON "AuditEvent"("orgId", "createdAt" DESC);

-- AddForeignKey
ALTER TABLE "AuditEvent" ADD CONSTRAINT "AuditEvent_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditEvent" ADD CONSTRAINT "AuditEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

