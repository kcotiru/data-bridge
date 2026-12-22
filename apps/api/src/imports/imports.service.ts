import { PassThrough, pipeline, type Readable, Transform } from "node:stream";
import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { stringify } from "csv-stringify";
import type { Request, Response } from "express";
import { z } from "zod";
import { config } from "../config";
import { ErrorType, type ImportStatus, Prisma } from "../generated/prisma/client";
import type { OrgContext } from "../orgs/roles.decorator";
import { assertHeaders, CsvFormatError, readCsv } from "../pipeline/csv";
import { formatError, processRow } from "../pipeline/process-row";
import { suggestMappings } from "../pipeline/suggest";
import type { ImportConfig, RowError, Value } from "../pipeline/types";
import { PrismaService } from "../prisma.service";
import { ImportQueue } from "../queue/import-queue";
import { StorageService } from "../storage/storage.service";
import { importConfigSchema, validateConfig } from "./config.schema";
import { invalidFile, readUpload } from "./upload";

const SAMPLE_ROWS = 20;
const SAMPLE_CELL_CHARS = 1000;
const sampleCell = (c: string) => (c.length > SAMPLE_CELL_CHARS ? Buffer.from(c.slice(0, SAMPLE_CELL_CHARS)).toString() : c);
const datasetIdSchema = z.uuid();

const notFound = () => new NotFoundException({ code: "NOT_FOUND", message: "Dataset not found" });
const importNotFound = () => new NotFoundException({ code: "NOT_FOUND", message: "Import not found" });
const invalidState = () => new ConflictException({ code: "INVALID_STATE", message: "This import can no longer be changed" });
const EDITABLE: ImportStatus[] = ["DRAFT", "VALIDATED"];
const DRAFT_STAGE: ImportStatus[] = ["DRAFT", "VALIDATING", "VALIDATED"];
/** Statuses import history shows: confirmed imports only (spec section 7). */
export const HISTORY_STATUSES = ["PENDING", "PROCESSING", "COMPLETED", "COMPLETED_WITH_ERRORS", "FAILED", "CANCELLED"] as const;
const ERROR_PAGE = 1000;
const MAX_DOWNLOADS_PER_USER = 2;
const errorSelect = { rowNumber: true, sourceColumn: true, fieldKey: true, errorType: true, message: true } as const;

// ponytail: offset paging capped at page 10,000; keyset on (createdAt DESC, id) if deep paging is needed.
const page = z.coerce.number().int().min(1).max(10_000).default(1);
const pageSize = (dflt: number) => z.coerce.number().int().min(1).max(100).default(dflt);
const day = z.iso.date(); // a day in tz
const ZONES = new Set([...Intl.supportedValuesOf("timeZone"), "UTC"]);
// Node's list has only the CLDR names (Asia/Calcutta, not Asia/Kolkata), so a zone is canonicalized first.
// An offset such as "+05:30" canonicalizes to itself and stays out (Postgres would invert its sign).
const canonicalZone = (s: string) => {
  try {
    return new Intl.DateTimeFormat("en", { timeZone: s }).resolvedOptions().timeZone;
  } catch {
    return "";
  }
};
/** IANA zone for day bounds and grouping; canonical and on this list, so it is safe to pass to AT TIME ZONE. */
export const tz = z
  .string()
  .transform(canonicalZone)
  .refine((s) => ZONES.has(s), "Unknown time zone")
  .default("UTC");
/** With mine=1 history also lists the caller's own drafts (My drafts); never anyone else's. */
const MY_DRAFTS = ["DRAFT", "VALIDATED"] as const;
export const historyQuery = z
  .strictObject({
    // A repeated ?status= arrives as an array, a single one as a string.
    status: z
      .preprocess((v) => (typeof v === "string" ? [v] : v), z.array(z.enum([...HISTORY_STATUSES, ...MY_DRAFTS])).min(1).max(HISTORY_STATUSES.length + 2))
      .optional(),
    mine: z.literal("1").optional(),
    datasetId: z.uuid().optional(),
    from: day.optional(),
    to: day.optional(),
    tz,
    page,
    pageSize: pageSize(20),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, "from must not be after to")
  .refine((q) => q.mine || !q.status?.some((s) => s === "DRAFT" || s === "VALIDATED"), { message: "Drafts are listed with mine=1 only", path: ["status"] });
export const errorsQuery = z.strictObject({ errorType: z.enum(ErrorType).optional(), page, pageSize: pageSize(50) });
export type HistoryQuery = z.infer<typeof historyQuery>;
export type ErrorsQuery = z.infer<typeof errorsQuery>;

/** Import history item, also the dashboard's recent list: select with importListSelect, map with toImportListItem. */
export const importListSelect = {
  id: true,
  datasetId: true,
  fileName: true,
  status: true,
  rowCount: true,
  successCount: true,
  failedCount: true,
  createdAt: true,
  finishedAt: true,
  dataset: { select: { name: true } },
  createdBy: { select: { id: true, name: true } },
} as const satisfies Prisma.ImportSelect;
export const toImportListItem = ({ dataset, ...r }: Prisma.ImportGetPayload<{ select: typeof importListSelect }>) => ({ ...r, datasetName: dataset.name });

const fieldSelect = { id: true, key: true, label: true, type: true, required: true, unique: true } as const;

// ponytail: whether spreadsheets evaluate the full-width = + - @ (U+FF1D, U+FF0B, U+FF0D, U+FF20) or a
// formula after leading whitespace is unconfirmed; the rule is deliberately broad. Narrow it once Excel,
// LibreOffice and Sheets are checked.
const FORMULA_START = /^\s*[=+\-@＝＋－＠]|^[\t\r]/;
const PLAIN_NUMBER = /^ *[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;
/** Prefixes ' to a cell a spreadsheet would run as a formula; plain numbers such as -5, +3.2 or " -5" pass through. */
export const csvSafe = (c: string) => (FORMULA_START.test(c) && !PLAIN_NUMBER.test(c) ? `'${c}` : c);

export const importFileKey = (orgId: string, importId: string) => `orgs/${orgId}/imports/${importId}.csv`;

@Injectable()
export class ImportsService {
  private readonly log = new Logger(ImportsService.name);
  // ponytail: in-process count of failed-rows CSV streams per user, correct because the API runs as one process.
  // Move it to Redis (INCR/DECR with a TTL) if the API ever runs more than one instance.
  private readonly downloads = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly queue: ImportQueue,
  ) {}

  // Spec section 9 "Upload": the request stream goes to S3 and the CSV parser at once; never held whole.
  async upload(org: OrgContext, userId: string, req: Request) {
    try {
      return await this.receive(org, userId, req);
    } catch (e) {
      // Stop feeding busboy and discard the rest of the body so the response can go out. Unpiping leaves the
      // req/busboy pipeline pending; a later abort still tears it down, and both are freed with the request.
      req.unpipe();
      req.resume();
      // P2025 (row gone) / P2003 (FK gone): the dataset was deleted while its upload streamed.
      if (e instanceof Prisma.PrismaClientKnownRequestError && (e.code === "P2025" || e.code === "P2003")) throw notFound();
      throw e;
    }
  }

  private async receive(org: OrgContext, userId: string, req: Request) {
    const { datasetId, fileName, file, finished } = await readUpload(req);
    if (!datasetIdSchema.safeParse(datasetId).success) {
      throw new BadRequestException({ code: "VALIDATION_FAILED", message: "datasetId must be a UUID", details: { reason: "INVALID_DATASET_ID" } });
    }
    const ds = await this.prisma.dataset.findFirst({
      where: { id: datasetId, orgId: org.orgId },
      select: { fields: { select: fieldSelect, orderBy: { position: "asc" } } },
    });
    if (!ds) throw notFound();
    if (!fileName.toLowerCase().endsWith(".csv") || fileName.length > 255) {
      throw invalidFile("The file must have a .csv extension and a name of at most 255 characters");
    }

    // fileKey is set with the scan results: the key needs the generated id.
    const { id } = await this.prisma.import.create({
      data: { orgId: org.orgId, datasetId, createdById: userId, fileKey: "", fileName, fileSize: 0, headers: [], rowCount: 0 },
      select: { id: true },
    });
    const fileKey = importFileKey(org.orgId, id);
    try {
      const scan = await this.scan(file, finished, fileKey);
      await this.prisma.import.update({
        where: { id },
        data: { fileKey, fileSize: scan.fileSize, headers: scan.headers, rowCount: scan.rowCount },
      });
      return { id, fileName, ...scan, suggestedConfig: { mappings: suggestMappings(scan.headers, ds.fields) } };
    } catch (e) {
      const results = await Promise.allSettled([this.storage.delete(fileKey), this.prisma.import.deleteMany({ where: { id } })]);
      for (const r of results) if (r.status === "rejected") this.log.error(`Upload cleanup failed for import ${id}`, r.reason);
      throw e;
    }
  }

  /** Tees the file into S3 and the CSV reader with a byte counter in front; resolves once both are done. */
  private async scan(file: Readable, finished: Promise<void>, key: string) {
    const maxBytes = config.importMaxFileBytes;
    const maxRows = config.importMaxRows;
    let fileSize = 0;
    const counter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        fileSize += chunk.length;
        if (fileSize > maxBytes) {
          cb(new PayloadTooLargeException({ code: "FILE_TOO_LARGE", message: `The file is larger than ${maxBytes} bytes` }));
        } else cb(null, chunk);
      },
    });
    const toS3 = new PassThrough();
    const toCsv = new PassThrough();
    counter.on("error", (e) => {
      toS3.destroy(e);
      toCsv.destroy(e);
    });
    // pipeline also covers a file already destroyed by a client abort before this point.
    pipeline(file, counter, () => {});
    counter.pipe(toS3);
    counter.pipe(toCsv);

    const uploading = this.storage.upload(key, toS3);
    const csv = readCsv(toCsv);
    const parsing = (async () => {
      const headers = await csv.headers;
      assertHeaders(headers);
      const sampleRows: string[][] = [];
      let rowCount = 0;
      for await (const { cells } of csv.rows) {
        if (++rowCount > maxRows) {
          throw new UnprocessableEntityException({ code: "TOO_MANY_ROWS", message: `The file has more than ${maxRows} data rows` });
        }
        // Bounded response: at most headers.length (<= 500) cells of SAMPLE_CELL_CHARS each; shorter rows stay as they are.
        // A cut cell is copied: V8's slice() can keep a reference to the whole parent string (up to 1 MiB).
        if (sampleRows.length < SAMPLE_ROWS) sampleRows.push(cells.slice(0, headers.length).map(sampleCell));
      }
      if (rowCount === 0) throw new CsvFormatError("The file has a header row but no data rows");
      return { headers, sampleRows, rowCount };
    })();

    try {
      const [, parsed] = await Promise.all([uploading, parsing, finished]);
      return { fileSize, headers: parsed.headers, sampleRows: parsed.sampleRows, rowCount: parsed.rowCount };
    } catch (e) {
      for (const s of [counter, toS3, toCsv]) s.destroy();
      // Let an in-flight PutObject settle so the caller's delete cannot run before it lands.
      await Promise.allSettled([uploading, parsing]);
      const cause = counter.errored ?? e; // the size limit wins over the premature-close errors it causes
      throw cause instanceof CsvFormatError ? invalidFile(cause.message) : cause;
    }
  }

  /** Saves the wizard config. A VALIDATED draft goes back to DRAFT and loses its validation results (spec section 9). */
  async saveConfig(org: OrgContext, id: string, cfg: ImportConfig) {
    const imp = await this.editable(org, id);
    const problems = validateConfig(cfg, imp.headers, imp.dataset.fields);
    if (problems.length > 0) throw new BadRequestException({ code: "INVALID_CONFIG", message: "The mapping has problems", details: problems });
    await this.prisma.$transaction(async (tx) => {
      // The status guard closes the race with a confirm or a validation start between the read and this write.
      const { count } = await tx.import.updateMany({
        where: { id, orgId: org.orgId, status: { in: EDITABLE } },
        data: { config: cfg, status: "DRAFT", validRows: 0, invalidRows: 0, processedRows: 0, validatedAt: null },
      });
      if (count === 0) throw invalidState();
      await tx.importRowError.deleteMany({ where: { importId: id, phase: "VALIDATION" } });
    });
    return { id, status: "DRAFT" as const, config: cfg };
  }

  /** Runs the pipeline on the first rows of the stored file; no uniqueness check (spec section 9). */
  async preview(org: OrgContext, id: string, cfg: ImportConfig) {
    const imp = await this.editable(org, id);
    const body = await this.storage.getStream(imp.fileKey);
    const rows: { rowNumber: number; cells: string[]; values: Record<string, Value>; errors: RowError[] }[] = [];
    try {
      for await (const { rowNumber, cells } of readCsv(body).rows) {
        const { values, errors } = processRow(cells, rowNumber, imp.headers, cfg, imp.dataset.fields);
        for (const [k, v] of Object.entries(values)) if (typeof v === "string") values[k] = sampleCell(v);
        rows.push({ rowNumber, cells: cells.slice(0, imp.headers.length).map(sampleCell), values, errors });
        if (rows.length === SAMPLE_ROWS) break;
      }
    } catch (e) {
      throw e instanceof CsvFormatError ? invalidFile(e.message) : e;
    } finally {
      body.destroy(); // aborts the S3 GET: the rest of the file is never downloaded
    }
    return { rows };
  }

  /**
   * DRAFT -> VALIDATING, then enqueue. The dataset row is share-locked so a concurrent schema edit or delete
   * (FOR UPDATE) waits, and the saved config is re-checked against the fields as they are now: schema edits
   * are allowed while DRAFT, so it can be stale. The status-guarded update settles a double click.
   */
  async validate(org: OrgContext, id: string) {
    const seq = await this.prisma.$transaction(async (tx) => {
      const imp = await tx.import.findFirst({ where: { id, orgId: org.orgId }, select: { status: true, fileKey: true, headers: true, config: true, datasetId: true } });
      if (!imp) throw importNotFound();
      if (imp.status !== "DRAFT" || imp.fileKey === "") throw invalidState();
      await tx.$queryRaw`SELECT 1 FROM "Dataset" WHERE id = ${imp.datasetId} AND "orgId" = ${org.orgId} FOR SHARE`;
      const fields = await tx.datasetField.findMany({ where: { datasetId: imp.datasetId }, select: fieldSelect, orderBy: { position: "asc" } });
      const cfg = importConfigSchema.safeParse(imp.config);
      const problems = cfg.success
        ? validateConfig(cfg.data, imp.headers, fields)
        : [imp.config === null ? "Save a mapping before validating" : "The saved mapping is no longer valid; save it again"];
      if (problems.length > 0) throw new BadRequestException({ code: "INVALID_CONFIG", message: "The mapping has problems", details: problems });
      // importRunSeq counts every validate and run attempt: the job carries it, so an orphan job from an earlier
      // attempt (an enqueue that timed out but landed) sees a newer seq and exits.
      const [updated] = await tx.import.updateManyAndReturn({
        where: { id, orgId: org.orgId, status: "DRAFT" },
        data: { status: "VALIDATING", lastError: null, validRows: 0, invalidRows: 0, processedRows: 0, validatedAt: null, importRunSeq: { increment: 1 } },
        select: { importRunSeq: true },
      });
      if (!updated) throw invalidState();
      return updated.importRunSeq;
    });
    // After commit, so the worker never sees an uncommitted VALIDATING.
    try {
      await this.queue.enqueueValidate(id, seq);
    } catch (e) {
      this.log.error(`Could not enqueue validation for import ${id}`, e instanceof Error ? e.stack : e);
      await this.prisma.import.updateMany({
        where: { id, status: "VALIDATING" },
        data: { status: "DRAFT", lastError: "Validation could not be started. Try again." },
      });
      throw new ServiceUnavailableException({ code: "QUEUE_UNAVAILABLE", message: "Validation could not be started. Try again." });
    }
    return { id, status: "VALIDATING" as const };
  }

  /** VALIDATED -> PENDING, then enqueue run n (spec section 9 "Import job"). */
  async confirm(org: OrgContext, id: string) {
    return this.queueRun(org, id, "VALIDATED", { processedRows: 0 });
  }

  /** FAILED -> PENDING with the next run seq; the job resumes from checkpointRow. Clears any stale cancel request. */
  async retry(org: OrgContext, id: string) {
    return this.queueRun(org, id, "FAILED", { finishedAt: null, cancelRequestedAt: null });
  }

  /**
   * PENDING -> CANCELLED (and its job removed); FAILED -> CANCELLED ("discard": releases the schema lock, keeps
   * finishedAt); PROCESSING -> cancelRequestedAt, and the worker stops at the next batch boundary. The status
   * change commits first: if removing the job fails or loses the race to a worker, the job finds CANCELLED and
   * does nothing.
   */
  async cancel(org: OrgContext, id: string) {
    const imp = await this.prisma.import.findFirst({ where: { id, orgId: org.orgId }, select: { importRunSeq: true, finishedAt: true } });
    if (!imp) throw importNotFound();
    const now = new Date();
    const pending = await this.prisma.import.updateMany({
      where: { id, orgId: org.orgId, status: "PENDING" },
      data: { status: "CANCELLED", cancelRequestedAt: now, finishedAt: now },
    });
    if (pending.count === 1) {
      await this.queue
        .removeRun(id, imp.importRunSeq)
        .catch((e: unknown) => this.log.error(`Could not remove the run job of cancelled import ${id}`, e instanceof Error ? e.stack : e));
      return { id, status: "CANCELLED" as const };
    }
    const discarded = await this.prisma.import.updateMany({
      where: { id, orgId: org.orgId, status: "FAILED" },
      data: { status: "CANCELLED", finishedAt: imp.finishedAt ?? now },
    });
    if (discarded.count === 1) return { id, status: "CANCELLED" as const };
    const running = await this.prisma.import.updateMany({ where: { id, orgId: org.orgId, status: "PROCESSING" }, data: { cancelRequestedAt: now } });
    if (running.count === 0) throw invalidState();
    return { id, status: "PROCESSING" as const };
  }

  /**
   * Spec section 9 "Results": confirmed imports, plus the caller's own drafts with mine=1. Two queries (page and
   * count) on Import(orgId, status, createdAt); mine=1 uses Import(createdById, orgId, createdAt, id). Day bounds
   * are computed in tz by Postgres (DST-correct) and compared against the raw createdAt, so the index still applies.
   */
  async history(org: OrgContext, q: HistoryQuery) {
    let bounds: { gte?: Date; lt?: Date } = {};
    if (q.from || q.to) {
      const [b] = await this.prisma.$queryRaw<{ gte: Date | null; lt: Date | null }[]>`
        SELECT (${q.from ?? null}::date::timestamp AT TIME ZONE ${q.tz}) AS gte, ((${q.to ?? null}::date + 1)::timestamp AT TIME ZONE ${q.tz}) AS lt`;
      bounds = { gte: b.gte ?? undefined, lt: b.lt ?? undefined };
    }
    const where: Prisma.ImportWhereInput = {
      orgId: org.orgId,
      status: { in: q.status ?? [...HISTORY_STATUSES] },
      createdById: q.mine ? org.userId : undefined,
      datasetId: q.datasetId,
      createdAt: bounds,
    };
    const [rows, total] = await Promise.all([
      this.prisma.import.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        select: importListSelect,
      }),
      this.prisma.import.count({ where }),
    ]);
    const items = rows.map(toImportListItem);
    return { items, total, page: q.page, pageSize: q.pageSize };
  }

  /** Polled every 2 s: a primary-key read plus the dataset name, never anything over the error table. */
  async detail(org: OrgContext, id: string) {
    const imp = await this.prisma.import.findFirst({
      where: { id, orgId: org.orgId },
      omit: { fileKey: true },
      include: { dataset: { select: { name: true } }, createdBy: { select: { name: true } } },
    });
    if (!imp) throw importNotFound();
    const { dataset, ...rest } = imp;
    if (rest.config !== null) return { ...rest, datasetName: dataset.name };
    // Never on a polled request: polling is VALIDATING/PENDING/PROCESSING only, and validate needs a saved config.
    const fields = await this.prisma.datasetField.findMany({ where: { datasetId: imp.datasetId }, select: fieldSelect, orderBy: { position: "asc" } });
    return { ...rest, datasetName: dataset.name, suggestedConfig: { mappings: suggestMappings(imp.headers, fields) } };
  }

  /**
   * One page read on ImportRowError(importId, rowNumber). Page 1 also runs one groupBy (a scan over every error
   * of the import) for the breakdown and the total; later pages return both as null and the client keeps page 1's.
   */
  async errors(org: OrgContext, id: string, q: ErrorsQuery) {
    await this.owned(org, id);
    const [groups, items] = await Promise.all([
      q.page === 1 ? this.prisma.importRowError.groupBy({ by: ["errorType"], where: { importId: id }, _count: true }) : null,
      this.prisma.importRowError.findMany({
        where: { importId: id, errorType: q.errorType },
        orderBy: [{ rowNumber: "asc" }, { id: "asc" }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        select: { id: true, phase: true, ...errorSelect },
      }),
    ]);
    if (!groups) return { items, total: null, breakdown: null };
    const breakdown = Object.fromEntries(groups.map((g) => [g.errorType, g._count])) as Partial<Record<ErrorType, number>>;
    const total = q.errorType ? (breakdown[q.errorType] ?? 0) : groups.reduce((n, g) => n + g._count, 0);
    return { items, total, breakdown };
  }

  /**
   * Streams the failed rows: the stored file merged with its errors in rowNumber order (spec section 9
   * "Results"). Backpressure runs from the response back to the S3 GET; a client disconnect destroys the
   * pipeline, which ends the generator and aborts the GET. Headers and cells go through csvSafe so an uploaded
   * formula cannot run when the file is opened; _row_number and _errors are ours (_errors starts with "Row ").
   * Each stream holds one of the shared S3 client's sockets, so a user gets MAX_DOWNLOADS_PER_USER at once
   * (on top of the route throttle) and every stream is cut off at config.csvStreamMaxMs.
   */
  async streamFailedRows(org: OrgContext, userId: string, id: string, res: Response) {
    const imp = await this.prisma.import.findFirst({ where: { id, orgId: org.orgId }, select: { status: true, fileKey: true, fileName: true, headers: true } });
    if (!imp) throw importNotFound();
    if (DRAFT_STAGE.includes(imp.status)) throw invalidState();

    // Check and increment with no await in between: the event loop makes the pair atomic.
    const active = this.downloads.get(userId) ?? 0;
    if (active >= MAX_DOWNLOADS_PER_USER) {
      throw new HttpException({ code: "TOO_MANY_DOWNLOADS", message: "Wait for a download to finish before starting another" }, HttpStatus.TOO_MANY_REQUESTS);
    }
    this.downloads.set(userId, active + 1);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      const n = (this.downloads.get(userId) ?? 1) - 1;
      if (n > 0) this.downloads.set(userId, n);
      else this.downloads.delete(userId);
    };

    let body: Readable;
    try {
      // Opened before any byte is sent, so a missing object is still a JSON error.
      body = await this.storage.getStream(imp.fileKey);
    } catch (e) {
      release();
      throw e;
    }
    res.attachment(`${imp.fileName.replace(/\.csv$/i, "")}-failed-rows.csv`); // also sets text/csv; charset=utf-8
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    const deadline = setTimeout(() => {
      this.log.warn(`Failed-rows CSV of import ${id} cut off after ${config.csvStreamMaxMs} ms`);
      res.destroy();
      body.destroy();
    }, config.csvStreamMaxMs);
    res.once("close", release); // frees the slot as soon as the connection goes, whatever the pipeline is doing
    pipeline(this.failedRecords(id, imp.headers, body), stringify(), res, (e) => {
      clearTimeout(deadline);
      release();
      if (e && (e as NodeJS.ErrnoException).code !== "ERR_STREAM_PREMATURE_CLOSE") {
        this.log.error(`Failed-rows CSV of import ${id} broke off`, e.stack);
      }
    });
  }

  private async *failedRecords(importId: string, headers: string[], body: Readable) {
    try {
      yield [...headers.map(csvSafe), "_row_number", "_errors"];
      const groups = this.errorGroups(importId);
      let next = await groups.next();
      if (next.done) return;
      for await (const { rowNumber, cells } of readCsv(body).rows) {
        while (next.value.rowNumber < rowNumber) {
          next = await groups.next();
          if (next.done) return; // no failed rows left: stop reading the file
        }
        if (next.value.rowNumber > rowNumber) continue;
        // ponytail: a malformed row is padded or cut to the header width so columns stay aligned; cells past
        // the last header are dropped (its MALFORMED_ROW message says so). Append them if users need them back.
        yield [...headers.map((_, i) => csvSafe(cells[i] ?? "")), String(rowNumber), next.value.errors.map(formatError).join("; ")];
      }
    } finally {
      body.destroy();
    }
  }

  /**
   * The import's errors grouped by row, read in pages of ERROR_PAGE on (importId, rowNumber). A full page can
   * end part-way through a row, so its last row is left for the next page. A row has at most one error per
   * field (100 fields max), so a page always holds more than one row.
   */
  private async *errorGroups(importId: string) {
    for (let after = 0; ; ) {
      const page = await this.prisma.importRowError.findMany({
        where: { importId, rowNumber: { gt: after } },
        orderBy: [{ rowNumber: "asc" }, { id: "asc" }],
        take: ERROR_PAGE,
        select: errorSelect,
      });
      const full = page.length === ERROR_PAGE;
      const held = full ? page[page.length - 1].rowNumber : Infinity;
      if (full && page[0].rowNumber === held) throw new Error(`Row ${held} of import ${importId} has ${ERROR_PAGE}+ errors`);
      let group: { rowNumber: number; errors: RowError[] } | undefined;
      for (const e of page) {
        if (e.rowNumber === held) break;
        if (group?.rowNumber !== e.rowNumber) {
          if (group) yield group;
          group = { rowNumber: e.rowNumber, errors: [] };
        }
        group.errors.push(e);
      }
      if (group) yield group;
      if (!full) return;
      after = held - 1;
    }
  }

  /**
   * Drafts only (DRAFT, VALIDATING, VALIDATED). The status guard and the delete are one statement, so a
   * concurrent confirm either commits first (409 here) or finds the row gone. Errors cascade. The object is
   * deleted after the commit; the key is derived, so an upload still streaming is covered too (it also cleans
   * up after itself when its final update finds the row gone). A failed S3 delete is logged, not fatal.
   */
  async remove(org: OrgContext, id: string) {
    const deleted = await this.prisma.$transaction(async (tx) => {
      const imp = await tx.import
        .delete({ where: { id, orgId: org.orgId, status: { in: DRAFT_STAGE } }, select: { fileName: true } })
        .catch((e) => {
          if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2025") return null;
          throw e;
        });
      if (!imp) return false;
      await tx.auditEvent.create({
        data: { orgId: org.orgId, actorId: org.userId, action: "import.draft_deleted", targetType: "import", targetId: id, meta: { fileName: imp.fileName } },
      });
      return true;
    });
    if (!deleted) {
      await this.owned(org, id);
      throw invalidState();
    }
    const key = importFileKey(org.orgId, id);
    await this.storage.delete(key).catch((e: unknown) => this.log.error(`Could not delete ${key}`, e instanceof Error ? e.stack : e));
  }

  /** 404 unless the import belongs to the org. */
  private async owned(org: OrgContext, id: string) {
    if (!(await this.prisma.import.findFirst({ where: { id, orgId: org.orgId }, select: { id: true } }))) throw importNotFound();
  }

  /**
   * from -> PENDING with importRunSeq + 1, then enqueue that seq after commit. The dataset row is share-locked
   * like validate (a schema edit or delete waits); the status-guarded update settles a double click. A failed
   * enqueue restores every field the transition changed (the seq stays used, so job ids never repeat).
   */
  private async queueRun(org: OrgContext, id: string, from: "VALIDATED" | "FAILED", data: Prisma.ImportUpdateManyMutationInput) {
    const { seq, prior } = await this.prisma.$transaction(async (tx) => {
      const imp = await tx.import.findFirst({
        where: { id, orgId: org.orgId },
        select: { status: true, validRows: true, datasetId: true, processedRows: true, queuedAt: true, finishedAt: true, cancelRequestedAt: true },
      });
      if (!imp) throw importNotFound();
      if (imp.status !== from) throw invalidState();
      if (imp.validRows === 0) throw new ConflictException({ code: "NOTHING_TO_IMPORT", message: "This import has no valid rows" });
      await tx.$queryRaw`SELECT 1 FROM "Dataset" WHERE id = ${imp.datasetId} AND "orgId" = ${org.orgId} FOR SHARE`;
      const [updated] = await tx.import.updateManyAndReturn({
        where: { id, orgId: org.orgId, status: from },
        data: { ...data, status: "PENDING", queuedAt: new Date(), lastError: null, importRunSeq: { increment: 1 } },
        select: { importRunSeq: true },
      });
      if (!updated) throw invalidState();
      const { processedRows, queuedAt, finishedAt, cancelRequestedAt } = imp;
      return { seq: updated.importRunSeq, prior: { processedRows, queuedAt, finishedAt, cancelRequestedAt } };
    });
    try {
      await this.queue.enqueueRun(id, seq);
    } catch (e) {
      this.log.error(`Could not enqueue run ${seq} of import ${id}`, e instanceof Error ? e.stack : e);
      const message = "The import could not be started. Try again.";
      await this.prisma.import.updateMany({ where: { id, status: "PENDING", importRunSeq: seq }, data: { ...prior, status: from, lastError: message } });
      throw new ServiceUnavailableException({ code: "QUEUE_UNAVAILABLE", message });
    }
    return { id, status: "PENDING" as const };
  }

  /** The org's import, if it is still a draft with its file stored. */
  private async editable(org: OrgContext, id: string) {
    const imp = await this.prisma.import.findFirst({
      where: { id, orgId: org.orgId },
      select: { status: true, fileKey: true, headers: true, dataset: { select: { fields: { select: fieldSelect, orderBy: { position: "asc" } } } } },
    });
    if (!imp) throw importNotFound();
    // An empty fileKey is an upload still streaming.
    if (!EDITABLE.includes(imp.status) || imp.fileKey === "") throw invalidState();
    return imp;
  }
}
