-- AlterTable
ALTER TABLE "Dataset" ADD COLUMN     "recordCount" INTEGER NOT NULL DEFAULT 0;

-- Hand-written: Prisma cannot express CHECK constraints.
ALTER TABLE "Dataset" ADD CONSTRAINT "Dataset_recordCount_nonnegative_check" CHECK ("recordCount" >= 0);
