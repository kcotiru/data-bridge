import { Injectable } from "@nestjs/common";
import { HISTORY_STATUSES, importListSelect, toImportListItem } from "../imports/imports.service";
import type { OrgContext } from "../orgs/roles.decorator";
import { PrismaService } from "../prisma.service";

type Counts = { completed: number; completedWithErrors: number; failed: number; cancelled: number; inProgress: number };
type TotalsRow = Counts & { total: number; recordsProcessed: bigint };
type ActivityRow = Counts & { date: string };

/** Spec section 10: confirmed imports only (PENDING and later), three queries whatever the import count. */
@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async get(org: OrgContext, tz: string) {
    const statuses = [...HISTORY_STATUSES];
    const [[totals], activity, recent] = await Promise.all([
      this.prisma.$queryRaw<TotalsRow[]>`
        SELECT COUNT(*)::int AS total,
          COUNT(*) FILTER (WHERE status = 'COMPLETED')::int AS completed,
          COUNT(*) FILTER (WHERE status = 'COMPLETED_WITH_ERRORS')::int AS "completedWithErrors",
          COUNT(*) FILTER (WHERE status = 'FAILED')::int AS failed,
          COUNT(*) FILTER (WHERE status IN ('PENDING', 'PROCESSING'))::int AS "inProgress",
          COUNT(*) FILTER (WHERE status = 'CANCELLED')::int AS cancelled,
          COALESCE(SUM("processedRows"), 0)::bigint AS "recordsProcessed"
        FROM "Import"
        WHERE "orgId" = ${org.orgId} AND status = ANY(${statuses}::"ImportStatus"[])`,
      // Days in tz (validated against the zone list) by createdAt, like the history date filters: 30 days ending
      // today, oldest first, empty days zero. The window bound is computed once and compared to the raw createdAt.
      this.prisma.$queryRaw<ActivityRow[]>`
        WITH days AS (SELECT (now() AT TIME ZONE ${tz})::date - n AS day FROM generate_series(29, 0, -1) AS n),
        counts AS (
          SELECT ("createdAt" AT TIME ZONE ${tz})::date AS day,
            COUNT(*) FILTER (WHERE status = 'COMPLETED') AS completed,
            COUNT(*) FILTER (WHERE status = 'COMPLETED_WITH_ERRORS') AS "completedWithErrors",
            COUNT(*) FILTER (WHERE status = 'FAILED') AS failed,
            COUNT(*) FILTER (WHERE status = 'CANCELLED') AS cancelled,
            COUNT(*) FILTER (WHERE status IN ('PENDING', 'PROCESSING')) AS "inProgress"
          FROM "Import"
          WHERE "orgId" = ${org.orgId}
            AND status = ANY(${statuses}::"ImportStatus"[])
            AND "createdAt" >= ((now() AT TIME ZONE ${tz})::date - 29)::timestamp AT TIME ZONE ${tz}
          GROUP BY 1
        )
        SELECT to_char(d.day, 'YYYY-MM-DD') AS date,
          COALESCE(c.completed, 0)::int AS completed,
          COALESCE(c."completedWithErrors", 0)::int AS "completedWithErrors",
          COALESCE(c.failed, 0)::int AS failed,
          COALESCE(c.cancelled, 0)::int AS cancelled,
          COALESCE(c."inProgress", 0)::int AS "inProgress"
        FROM days d LEFT JOIN counts c USING (day)
        ORDER BY d.day`,
      this.prisma.import.findMany({
        where: { orgId: org.orgId, status: { in: statuses } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 5,
        select: importListSelect,
      }),
    ]);
    return {
      totals: { ...totals, recordsProcessed: Number(totals.recordsProcessed) },
      activity,
      recent: recent.map(toImportListItem),
    };
  }
}
