import { Body, Controller, Delete, Get, HttpCode, Param, Post, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { CurrentUser, type AuthUser } from "../auth/decorators";
import { ZodPipe } from "../common/zod.pipe";
import { importConfigSchema } from "../imports/config.schema";
import { OrgMemberGuard } from "../orgs/org-member.guard";
import { Org, type OrgContext } from "../orgs/roles.decorator";
import { TemplatesService } from "./templates.service";

const NUL = String.fromCharCode(0);
// With the u flag \p{Cs} matches only unpaired surrogates: the same test as String#isWellFormed (ES2024, not in our TS lib).
const LONE_SURROGATE = /\p{Cs}/u;
const name = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine((s) => !s.includes(NUL) && !LONE_SURROGATE.test(s), "Name must be valid text without NUL characters");
const createSchema = z.strictObject({ name, config: importConfigSchema });

// Any role (spec section 8). Applying a template happens in the client.
@UseGuards(OrgMemberGuard)
@Controller("orgs/:orgId/datasets/:datasetId/templates")
export class TemplatesController {
  constructor(private readonly templates: TemplatesService) {}

  @Get()
  list(@Org() org: OrgContext, @Param("datasetId") datasetId: string) {
    return this.templates.list(org, datasetId);
  }

  @Post()
  create(
    @Org() org: OrgContext,
    @CurrentUser() user: AuthUser,
    @Param("datasetId") datasetId: string,
    @Body(new ZodPipe(createSchema)) body: z.infer<typeof createSchema>,
  ) {
    return this.templates.create(org, datasetId, user.id, body.name, body.config);
  }

  @Delete(":templateId")
  @HttpCode(204)
  async remove(@Org() org: OrgContext, @Param("datasetId") datasetId: string, @Param("templateId") id: string) {
    await this.templates.remove(org, datasetId, id);
  }
}
