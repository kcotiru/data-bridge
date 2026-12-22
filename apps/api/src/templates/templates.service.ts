import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import type { OrgContext } from "../orgs/roles.decorator";
import type { ImportConfig } from "../pipeline/types";
import { PrismaService } from "../prisma.service";

const select = { id: true, name: true, config: true, createdAt: true } as const;
const notFound = (what: string) => new NotFoundException({ code: "NOT_FOUND", message: `${what} not found` });

@Injectable()
export class TemplatesService {
  constructor(private readonly prisma: PrismaService) {}

  // ponytail: first 200 by name, no paging; add it if a dataset collects more templates than that.
  async list(org: OrgContext, datasetId: string) {
    const ds = await this.prisma.dataset.findFirst({ where: { id: datasetId, orgId: org.orgId }, select: { id: true } });
    if (!ds) throw notFound("Dataset");
    return this.prisma.mappingTemplate.findMany({ where: { orgId: org.orgId, datasetId }, select, orderBy: { name: "asc" }, take: 200 });
  }

  async create(org: OrgContext, datasetId: string, userId: string, name: string, config: ImportConfig) {
    // The (orgId, datasetId) FK proves the dataset is in this org (P2003), the (datasetId, name) unique index the name (P2002).
    return this.prisma.mappingTemplate
      .create({ data: { orgId: org.orgId, datasetId, name, config: config as Prisma.InputJsonValue, createdById: userId }, select })
      .catch((e) => {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
          throw new ConflictException({ code: "NAME_TAKEN", message: "A template with this name already exists for this dataset" });
        }
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2003") throw notFound("Dataset");
        throw e;
      });
  }

  async remove(org: OrgContext, datasetId: string, id: string) {
    await this.prisma.$transaction(async (tx) => {
      const t = await tx.mappingTemplate.delete({ where: { id, orgId: org.orgId, datasetId }, select: { name: true } }).catch((e) => {
        throw e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2025" ? notFound("Template") : e;
      });
      await tx.auditEvent.create({
        data: { orgId: org.orgId, actorId: org.userId, action: "template.deleted", targetType: "template", targetId: id, meta: { name: t.name } },
      });
    });
  }
}
