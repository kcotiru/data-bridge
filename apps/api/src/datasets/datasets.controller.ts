import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { ZodPipe } from "../common/zod.pipe";
import { FieldType } from "../generated/prisma/client";
import { OrgMemberGuard } from "../orgs/org-member.guard";
import { Org, type OrgContext, Roles } from "../orgs/roles.decorator";
import { DatasetsService } from "./datasets.service";

const newField = z.strictObject({
  key: z.string().regex(/^[a-z][a-z0-9_]{0,62}$/),
  label: z.string().trim().min(1).max(100),
  type: z.enum(FieldType),
  required: z.boolean(),
  unique: z.boolean(),
});
const fieldList = <T extends z.ZodType<{ key: string; id?: string }>>(item: T) =>
  z
    .array(item)
    .min(1)
    .max(100)
    .refine((fs) => new Set(fs.map((f) => f.key)).size === fs.length, "Field keys must be unique")
    .refine((fs) => {
      const ids = fs.flatMap((f) => (f.id ? [f.id] : []));
      return new Set(ids).size === ids.length;
    }, "Field ids must be unique");

const name = z.string().trim().min(1).max(100);
const description = z.string().trim().max(1000);
const createSchema = z.strictObject({ name, description: description.optional(), fields: fieldList(newField) });
// version: the Dataset.version the client loaded (optimistic concurrency, 409 STALE_DATASET when it moved).
const version = z.number().int().min(0).max(2_147_483_647);
const updateSchema = z.strictObject({ name: name.optional(), description: description.nullable().optional(), version });
const fieldsSchema = z.strictObject({ fields: fieldList(newField.extend({ id: z.uuid().optional() })), version });
// ponytail: offset capped at 10k rows; keyset on (createdAt DESC, id) if deep paging is needed
const recordsQuery = z
  .strictObject({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(50),
  })
  .refine((q) => (q.page - 1) * q.pageSize < 10_000, "Page is beyond the first 10,000 records");

@UseGuards(OrgMemberGuard)
@Controller("orgs/:orgId/datasets")
export class DatasetsController {
  constructor(private readonly datasets: DatasetsService) {}

  @Get()
  list(@Org() org: OrgContext) {
    return this.datasets.list(org);
  }

  @Roles("OWNER", "ADMIN")
  @Post()
  create(@Org() org: OrgContext, @Body(new ZodPipe(createSchema)) body: z.infer<typeof createSchema>) {
    return this.datasets.create(org, body.name, body.description, body.fields);
  }

  @Get(":datasetId")
  get(@Org() org: OrgContext, @Param("datasetId") id: string) {
    return this.datasets.get(org, id);
  }

  @Roles("OWNER", "ADMIN")
  @Patch(":datasetId")
  update(@Org() org: OrgContext, @Param("datasetId") id: string, @Body(new ZodPipe(updateSchema)) body: z.infer<typeof updateSchema>) {
    const { version, ...data } = body;
    return this.datasets.update(org, id, version, data);
  }

  @Roles("OWNER", "ADMIN")
  @Put(":datasetId/fields")
  replaceFields(@Org() org: OrgContext, @Param("datasetId") id: string, @Body(new ZodPipe(fieldsSchema)) body: z.infer<typeof fieldsSchema>) {
    return this.datasets.replaceFields(org, id, body.version, body.fields);
  }

  @Roles("OWNER", "ADMIN")
  @Delete(":datasetId")
  @HttpCode(204)
  async remove(@Org() org: OrgContext, @Param("datasetId") id: string) {
    await this.datasets.remove(org, id);
  }

  @Get(":datasetId/records")
  records(@Org() org: OrgContext, @Param("datasetId") id: string, @Query(new ZodPipe(recordsQuery)) q: z.infer<typeof recordsQuery>) {
    return this.datasets.records(org, id, q.page, q.pageSize);
  }
}
