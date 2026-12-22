import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { type ImportStatus, Prisma } from "../generated/prisma/client";
import type { OrgContext } from "../orgs/roles.decorator";
import { PrismaService } from "../prisma.service";
import { StorageService } from "../storage/storage.service";
import { checkSchemaChange, type FieldInput } from "./schema-lock";

// Spec section 7: these freeze field definitions; delete is blocked only by the running ones. FAILED locks too:
// a retry resumes under the current fields. Cancelling a FAILED import discards it and releases the lock.
const SCHEMA_LOCKING: ImportStatus[] = ["VALIDATING", "VALIDATED", "PENDING", "PROCESSING", "FAILED"];
const DELETE_BLOCKING: ImportStatus[] = ["VALIDATING", "PENDING", "PROCESSING"];

const fieldSelect = { id: true, key: true, label: true, type: true, required: true, unique: true, position: true } as const;

const notFound = () => new NotFoundException({ code: "NOT_FOUND", message: "Dataset not found" });
const stale = () => new ConflictException({ code: "STALE_DATASET", message: "Someone else saved changes to this dataset" });
const DRAFTS: ImportStatus[] = ["VALIDATING", "VALIDATED"];
const nameTaken = (e: unknown) => {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
    return new ConflictException({ code: "NAME_TAKEN", message: "A dataset with this name already exists" });
  }
  return e;
};

@Injectable()
export class DatasetsService {
  private readonly log = new Logger(DatasetsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  // ponytail: first 200 datasets by name, no paging; add cursor paging if an org outgrows that.
  async list(org: OrgContext) {
    const rows = await this.prisma.dataset.findMany({
      where: { orgId: org.orgId },
      select: { id: true, name: true, description: true, recordCount: true, updatedAt: true },
      orderBy: { name: "asc" },
      take: 200,
    });
    // Counted only for the listed datasets: a relation _count would group every org's fields.
    const counts = await this.prisma.datasetField.groupBy({
      by: ["datasetId"],
      where: { datasetId: { in: rows.map((d) => d.id) } },
      _count: true,
    });
    const fieldCount = new Map(counts.map((c) => [c.datasetId, c._count]));
    return rows.map((d) => ({ ...d, fieldCount: fieldCount.get(d.id) ?? 0 }));
  }

  async create(org: OrgContext, name: string, description: string | undefined, fields: FieldInput[]) {
    const ds = await this.prisma.dataset
      .create({
        data: { orgId: org.orgId, name, description, fields: { create: fields.map((f, position) => ({ ...f, position })) } },
        select: { id: true },
      })
      .catch((e) => {
        throw nameTaken(e);
      });
    return this.get(org, ds.id);
  }

  async get(org: OrgContext, id: string) {
    const ds = await this.prisma.dataset.findFirst({
      where: { id, orgId: org.orgId },
      select: {
        id: true,
        name: true,
        description: true,
        version: true,
        createdAt: true,
        updatedAt: true,
        recordCount: true,
        fields: { select: fieldSelect, orderBy: { position: "asc" } },
      },
    });
    if (!ds) throw notFound();
    // The imports holding the schema lock, so the UI can link to them (a VALIDATED draft never shows in history).
    // A MEMBER sees other people's confirmed imports but only their own drafts, as in history (mine=1).
    // Served by the (orgId, datasetId) index; a dataset has few imports in these statuses.
    const where = { orgId: org.orgId, datasetId: id, status: { in: SCHEMA_LOCKING } };
    const visible: Prisma.ImportWhereInput =
      org.role === "MEMBER" ? { ...where, OR: [{ status: { notIn: DRAFTS } }, { createdById: org.userId }] } : where;
    const [activeImports, hasActiveImport] = await Promise.all([
      this.prisma.import.findMany({
        where: visible,
        select: { id: true, status: true, fileName: true, createdAt: true },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 5,
      }),
      org.role === "MEMBER" ? this.hasImport(this.prisma, org.orgId, id, SCHEMA_LOCKING) : undefined,
    ]);
    return { ...ds, locked: { hasRecords: ds.recordCount > 0, hasActiveImport: hasActiveImport ?? activeImports.length > 0, activeImports } };
  }

  async update(org: OrgContext, id: string, version: number, data: { name?: string; description?: string | null }) {
    const { count } = await this.prisma.dataset
      .updateMany({ where: { id, orgId: org.orgId, version }, data: { ...data, version: { increment: 1 } } })
      .catch((e) => {
        throw nameTaken(e);
      });
    if (count === 0) {
      const exists = await this.prisma.dataset.findFirst({ where: { id, orgId: org.orgId }, select: { id: true } });
      throw exists ? stale() : notFound();
    }
    return this.get(org, id);
  }

  async replaceFields(org: OrgContext, id: string, version: number, next: FieldInput[]) {
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, org.orgId, id);
      // Under the row lock, so a concurrent PATCH or PUT has either committed its bump or not started.
      const { count } = await tx.dataset.updateMany({ where: { id, version }, data: { version: { increment: 1 }, updatedAt: new Date() } });
      if (count === 0) throw stale();
      const current = await tx.datasetField.findMany({ where: { datasetId: id } });
      const known = new Set(current.map((f) => f.id));
      if (next.some((f) => f.id && !known.has(f.id))) {
        throw new BadRequestException({ code: "VALIDATION_FAILED", message: "Unknown field id for this dataset", details: { reason: "UNKNOWN_FIELD_ID" } });
      }
      const hasRecords = (await tx.record.findFirst({ where: { datasetId: id }, select: { id: true } })) !== null;
      const hasActiveImport = await this.hasImport(tx, org.orgId, id, SCHEMA_LOCKING);
      const check = checkSchemaChange(current, next, { hasRecords, hasActiveImport });
      if (!check.ok) throw new ConflictException({ code: "SCHEMA_LOCKED", message: check.reason, details: { reason: check.code } });

      const kept = new Set(next.flatMap((f) => (f.id ? [f.id] : [])));
      await tx.datasetField.deleteMany({ where: { datasetId: id, id: { notIn: [...kept] } } });
      // Park renamed keys on the field id first, so swaps or reuse of a key do not hit (datasetId, key).
      const renamed = next.filter((f) => f.id && current.find((c) => c.id === f.id)!.key !== f.key);
      // ponytail: one UPDATE per field, bounded by the 100-field cap. Batch into one statement if that cap grows.
      for (const f of renamed) await tx.datasetField.update({ where: { id: f.id }, data: { key: f.id! } });
      for (const [position, { id: fieldId, ...f }] of next.entries()) {
        if (fieldId) await tx.datasetField.update({ where: { id: fieldId }, data: { ...f, position } });
      }
      const added = next.flatMap((f, position) => (f.id ? [] : [{ ...f, position, datasetId: id }]));
      if (added.length > 0) await tx.datasetField.createMany({ data: added });
    });
    return this.get(org, id);
  }

  async remove(org: OrgContext, id: string) {
    const fileKeys = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, org.orgId, id);
      if (await this.hasImport(tx, org.orgId, id, DELETE_BLOCKING)) {
        throw new ConflictException({ code: "DATASET_BUSY", message: "This dataset has an import in progress" });
      }
      // Read before the cascade (fields, records, templates, imports) removes the rows that name the files.
      // An upload still in flight has an empty fileKey; it deletes its own object when its final update fails.
      const imports = await tx.import.findMany({ where: { orgId: org.orgId, datasetId: id, fileKey: { not: "" } }, select: { fileKey: true } });
      const { name } = await tx.dataset.delete({ where: { id }, select: { name: true } });
      await tx.auditEvent.create({
        data: { orgId: org.orgId, actorId: org.userId, action: "dataset.deleted", targetType: "dataset", targetId: id, meta: { name } },
      });
      return imports.map((i) => i.fileKey);
    });
    // After commit, so a rollback never loses files. A failed delete leaves an orphan object: logged, not fatal.
    // ponytail: one DeleteObject per import, all at once (the S3 client caps sockets); DeleteObjects in pages of 1,000 if datasets get thousands of imports.
    await Promise.all(
      fileKeys.map((key) => this.storage.delete(key).catch((e: unknown) => this.log.error(`Could not delete ${key}`, e instanceof Error ? e.stack : e))),
    );
  }

  // Ownership after org verification: datasetId alone, so Postgres walks the
  // (datasetId, createdAt DESC, id) index without a sort.
  async records(org: OrgContext, id: string, page: number, pageSize: number) {
    const ds = await this.prisma.dataset.findFirst({ where: { id, orgId: org.orgId }, select: { recordCount: true } });
    if (!ds) throw notFound();
    const items = await this.prisma.record.findMany({
      where: { datasetId: id },
      select: { id: true, rowNumber: true, importId: true, data: true, createdAt: true },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    });
    return { items, total: ds.recordCount, page, pageSize };
  }

  // Row lock on the dataset: serialises schema edits and deletes against each other. Import status
  // transitions that start validation must take the same lock (Task 9) for the schema check to hold.
  private async lock(tx: Prisma.TransactionClient, orgId: string, id: string) {
    const rows = await tx.$queryRaw<unknown[]>`SELECT 1 FROM "Dataset" WHERE id = ${id} AND "orgId" = ${orgId} FOR UPDATE`;
    if (rows.length === 0) throw notFound();
  }

  private async hasImport(db: Prisma.TransactionClient, orgId: string, datasetId: string, status: ImportStatus[]) {
    return (await db.import.findFirst({ where: { orgId, datasetId, status: { in: status } }, select: { id: true } })) !== null;
  }
}
