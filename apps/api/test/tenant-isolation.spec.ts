import type { INestApplication } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp } from "./helpers/app";
import { addMember, registerUser, type TestAgent } from "./helpers/auth";
import { resetDb } from "./helpers/db";
import { listKeys } from "./helpers/s3";
import { contentHashes } from "./helpers/snapshot";

// Spec sections 8 and 11: user B (own org) calls every /api/orgs/:orgId/* route against org A's resources.
// Pass 1 (guard): A's orgId in the path. Every call must be a 404 from OrgMemberGuard.
// Pass 2 (service filters): B's OWN orgId in the path (B is OWNER there, so the guard lets it through) with
// A's nested ids. Only the services' orgId filters stand between B and A's rows (no RLS, spec section 8).
// Both passes must change nothing: a content hash per table, plus org A's S3 keys.

const EXPECTED_ROUTE_COUNT = 31;
const ORG_PREFIX = "/api/orgs/:orgId";
// The routes outside /api/orgs/:orgId. A new route anywhere fails until it is classified here or in FIXTURES.
const NON_ORG_ROUTES = [
  "GET /api/health",
  "POST /api/auth/register",
  "POST /api/auth/login",
  "POST /api/auth/logout",
  "GET /api/auth/me",
  "PATCH /api/auth/me",
  "POST /api/auth/me/password",
  "GET /api/invitations/:token",
  "POST /api/invitations/:token/accept",
];
// Pass 2 skips routes that take no nested id: with B's own orgId they only act on B's own org.
const NO_NESTED_ID = [
  "GET /api/orgs/:orgId",
  "PATCH /api/orgs/:orgId",
  "GET /api/orgs/:orgId/members",
  "POST /api/orgs/:orgId/invitations",
  "GET /api/orgs/:orgId/invitations",
  "GET /api/orgs/:orgId/datasets",
  "POST /api/orgs/:orgId/datasets",
  "GET /api/orgs/:orgId/imports",
  "GET /api/orgs/:orgId/dashboard",
];

type Seed = {
  orgId: string;
  datasetId: string;
  fieldId: string;
  templateId: string;
  draftId: string;
  completedId: string;
  invitationId: string;
  memberId: string;
};
type Fixture = { params?: (s: Seed) => Record<string, string>; body?: unknown; upload?: true };

const mapping = { mappings: [{ fieldKey: "email", sourceColumn: "Email", transforms: [{ type: "TRIM" }] }] };
const fieldDef = (key: string) => ({ key, label: key, type: "STRING", required: false, unique: false });
const CSV = "Email,Name\nann@x.com,Ann\nbob@,Bob\n";
const draft = (s: Seed) => ({ id: s.draftId });
const completed = (s: Seed) => ({ id: s.completedId });
const dataset = (s: Seed) => ({ datasetId: s.datasetId });

// One entry per route, keyed "METHOD path" exactly as the router registers it. Bodies are valid so a pipe
// could never be the reason for a 404; the guard probe below shows the guard runs before the pipes anyway.
const FIXTURES: Record<string, Fixture> = {
  "GET /api/orgs/:orgId": {},
  "PATCH /api/orgs/:orgId": { body: { name: "Hijacked" } },
  "GET /api/orgs/:orgId/members": {},
  "PATCH /api/orgs/:orgId/members/:userId": { params: (s) => ({ userId: s.memberId }), body: { role: "OWNER" } },
  "DELETE /api/orgs/:orgId/members/:userId": { params: (s) => ({ userId: s.memberId }) },
  "POST /api/orgs/:orgId/invitations": { body: { email: "evil@example.com", role: "OWNER" } },
  "GET /api/orgs/:orgId/invitations": {},
  "DELETE /api/orgs/:orgId/invitations/:id": { params: (s) => ({ id: s.invitationId }) },
  "GET /api/orgs/:orgId/datasets": {},
  "POST /api/orgs/:orgId/datasets": { body: { name: "Planted", fields: [fieldDef("a")] } },
  "GET /api/orgs/:orgId/datasets/:datasetId": { params: dataset },
  "PATCH /api/orgs/:orgId/datasets/:datasetId": { params: dataset, body: { name: "Renamed", version: 0 } },
  "PUT /api/orgs/:orgId/datasets/:datasetId/fields": { params: dataset, body: { fields: [fieldDef("only")], version: 0 } },
  "DELETE /api/orgs/:orgId/datasets/:datasetId": { params: dataset },
  "GET /api/orgs/:orgId/datasets/:datasetId/records": { params: dataset },
  "GET /api/orgs/:orgId/imports": {},
  "GET /api/orgs/:orgId/imports/:id": { params: draft },
  "GET /api/orgs/:orgId/imports/:id/errors": { params: completed },
  "GET /api/orgs/:orgId/imports/:id/failed-rows.csv": { params: completed },
  "DELETE /api/orgs/:orgId/imports/:id": { params: draft },
  "POST /api/orgs/:orgId/imports": { upload: true },
  "PUT /api/orgs/:orgId/imports/:id/config": { params: draft, body: { config: mapping } },
  "POST /api/orgs/:orgId/imports/:id/validate": { params: draft },
  "POST /api/orgs/:orgId/imports/:id/confirm": { params: completed },
  "POST /api/orgs/:orgId/imports/:id/cancel": { params: draft },
  "POST /api/orgs/:orgId/imports/:id/retry": { params: completed },
  "POST /api/orgs/:orgId/imports/:id/preview": { params: draft, body: { config: mapping } },
  "GET /api/orgs/:orgId/datasets/:datasetId/templates": { params: dataset },
  "POST /api/orgs/:orgId/datasets/:datasetId/templates": { params: dataset, body: { name: "Planted", config: mapping } },
  "DELETE /api/orgs/:orgId/datasets/:datasetId/templates/:templateId": { params: (s) => ({ ...dataset(s), templateId: s.templateId }) },
  "GET /api/orgs/:orgId/dashboard": {},
};

type RouteLayer = { route?: { path: string; methods: Record<string, boolean> } };

// Every route the Express router holds, as "METHOD path".
function allRoutes(app: INestApplication): string[] {
  const router = (app.getHttpAdapter().getInstance() as { router: { stack: RouteLayer[] } }).router;
  return router.stack.flatMap((l) => (l.route ? Object.keys(l.route.methods).map((m) => `${m.toUpperCase()} ${l.route!.path}`) : []));
}

describe("tenant isolation: user B against org A on every org-scoped route", () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  let a: Seed;
  let b: { agent: TestAgent; orgId: string };
  let bDatasetId: string; // a dataset in B's own org

  beforeAll(async () => {
    t = await createTestApp();
    await resetDb(t.prisma);

    const owner = await registerUser(t.app);
    const org = `/api/orgs/${owner.orgId}`;
    const ds = await owner.agent
      .post(`${org}/datasets`)
      .send({ name: "People", fields: [{ ...fieldDef("email"), type: "EMAIL", unique: true }, fieldDef("name")] })
      .expect(201);
    const datasetId: string = ds.body.id;
    const fieldId: string = ds.body.fields[0].id;
    const tpl = await owner.agent.post(`${org}/datasets/${datasetId}/templates`).send({ name: "T", config: mapping }).expect(201);
    const upload = async () =>
      (await owner.agent.post(`${org}/imports`).field("datasetId", datasetId).attach("file", Buffer.from(CSV), "people.csv").expect(201)).body.id as string;
    const draftId = await upload();
    await owner.agent.put(`${org}/imports/${draftId}/config`).send({ config: mapping }).expect(200);
    // A finished import with a failed row: the failed-rows CSV, errors and retry/confirm routes all have something to find.
    const completedId = await upload();
    await t.prisma.import.update({
      where: { id: completedId },
      data: { status: "COMPLETED_WITH_ERRORS", config: mapping, rowCount: 2, invalidRows: 1, failedCount: 1, finishedAt: new Date() },
    });
    await t.prisma.importRowError.create({
      data: { importId: completedId, rowNumber: 3, sourceColumn: "Email", fieldKey: "email", errorType: "INVALID_EMAIL", message: "bad", phase: "VALIDATION" },
    });
    await t.prisma.record.create({ data: { orgId: owner.orgId, datasetId, importId: completedId, rowNumber: 2, data: { email: "ann@x.com" } } });
    const inv = await owner.agent.post(`${org}/invitations`).send({ email: "invitee@example.com", role: "MEMBER" }).expect(201);
    const member = await registerUser(t.app);
    await addMember(t.prisma, owner.orgId, member.user.id, "MEMBER");
    a = {
      orgId: owner.orgId,
      datasetId,
      fieldId,
      templateId: tpl.body.id,
      draftId,
      completedId,
      invitationId: inv.body.invitation.id,
      memberId: member.user.id,
    };

    const other = await registerUser(t.app); // B: owner of their own org, member of nothing in A
    b = { agent: other.agent, orgId: other.orgId };
    const bds = await other.agent.post(`/api/orgs/${b.orgId}/datasets`).send({ name: "B data", fields: [fieldDef("x")] }).expect(201);
    bDatasetId = bds.body.id;
  });
  afterAll(() => t.close());

  // Table content hashes (Session excluded, see helpers/snapshot.ts) plus org A's S3 keys.
  async function snapshot() {
    return { tables: await contentHashes(t.prisma), s3Keys: (await listKeys(`orgs/${a.orgId}/`)).sort() };
  }

  const urlFor = (route: string, fx: Fixture, orgId = a.orgId, over: Record<string, string> = {}) => {
    const params: Record<string, string> = { orgId, ...fx.params?.(a), ...over };
    return route.split(" ")[1].replace(/:(\w+)/g, (_, k: string) => {
      if (!(k in params)) throw new Error(`${route}: no fixture value for :${k}`);
      return params[k];
    });
  };

  it(`covers exactly the ${EXPECTED_ROUTE_COUNT} org-scoped routes, each with a fixture, and classifies every other route`, () => {
    const routes = allRoutes(t.app);
    const orgScoped = routes.filter((r) => r.split(" ")[1].startsWith(ORG_PREFIX));
    const unmapped = orgScoped.filter((r) => !(r in FIXTURES));
    const stale = Object.keys(FIXTURES).filter((r) => !routes.includes(r));
    expect(unmapped, `routes without a fixture (add one to FIXTURES): ${unmapped.join(", ")}`).toEqual([]);
    expect(stale, `fixtures for routes that no longer exist: ${stale.join(", ")}`).toEqual([]);
    expect(orgScoped).toHaveLength(EXPECTED_ROUTE_COUNT);
    const unclassified = routes.filter((r) => !(r in FIXTURES) && !NON_ORG_ROUTES.includes(r));
    expect(unclassified, `routes that are neither in FIXTURES nor NON_ORG_ROUTES: ${unclassified.join(", ")}`).toEqual([]);
    const missing = NON_ORG_ROUTES.filter((r) => !routes.includes(r));
    expect(missing, `NON_ORG_ROUTES entries that no longer exist: ${missing.join(", ")}`).toEqual([]);
    const badSkips = NO_NESTED_ID.filter((r) => !(r in FIXTURES));
    expect(badSkips, `NO_NESTED_ID entries without a fixture: ${badSkips.join(", ")}`).toEqual([]);
    expect(routes).toHaveLength(EXPECTED_ROUTE_COUNT + NON_ORG_ROUTES.length);
  });

  // Sends B's request for a route and returns the response.
  const callAsB = (route: string, fx: Fixture, url: string) => {
    let req = b.agent[route.split(" ")[0].toLowerCase() as "get" | "post" | "put" | "patch" | "delete"](url);
    if (fx.upload) req = req.field("datasetId", a.datasetId).attach("file", Buffer.from(CSV), "evil.csv");
    else if (fx.body !== undefined) req = req.send(fx.body as object);
    return req;
  };

  it.each(Object.keys(FIXTURES))("pass 1 (guard): %s is 404 for a non-member and changes nothing", async (route) => {
    const fx = FIXTURES[route];
    const before = await snapshot();
    const res = await callAsB(route, fx, urlFor(route, fx));

    // The message proves the guard answered, not a service's own "not found" for a missing row.
    expect({ status: res.status, code: res.body.code, message: res.body.message }).toEqual({
      status: 404,
      code: "NOT_FOUND",
      message: "Organization not found",
    });
    expect(await snapshot()).toEqual(before);
  });

  // B's own orgId, A's nested ids. The services answer 404 "<thing> not found" (code NOT_FOUND): a row of another
  // org looks like a missing one. The message names what was not found, so it is only checked to be a 404 NOT_FOUND
  // that is not the guard's own "Organization not found" (B is a member here, so the guard must have passed).
  it.each(Object.keys(FIXTURES).filter((r) => !NO_NESTED_ID.includes(r)))("pass 2 (service filter): %s with B's own orgId and A's ids is 404 and changes nothing", async (route) => {
    const fx = FIXTURES[route];
    const before = await snapshot();
    const res = await callAsB(route, fx, urlFor(route, fx, b.orgId));
    expect({ status: res.status, code: res.body.code }).toEqual({ status: 404, code: "NOT_FOUND" });
    expect(res.body.message).not.toBe("Organization not found");
    expect(await snapshot()).toEqual(before);
  });

  // The one id that is foreign but not the resource being addressed: B's own dataset with A's template or field id.
  it("pass 2: B's own dataset with A's template id is 404 and deletes nothing", async () => {
    const before = await snapshot();
    const route = "DELETE /api/orgs/:orgId/datasets/:datasetId/templates/:templateId";
    const res = await callAsB(route, FIXTURES[route], urlFor(route, FIXTURES[route], b.orgId, { datasetId: bDatasetId }));
    expect({ status: res.status, code: res.body.code }).toEqual({ status: 404, code: "NOT_FOUND" });
    expect(await snapshot()).toEqual(before);
  });

  // Field ids in the PUT body are checked against the dataset's own fields. A foreign id is a 400 (the id is
  // not one of this dataset's fields) before any field is touched, never a write to A's field.
  it("pass 2: B's own dataset with A's field id in the body is 400 and changes nothing", async () => {
    const before = await snapshot();
    const res = await b.agent.put(`/api/orgs/${b.orgId}/datasets/${bDatasetId}/fields`).send({ fields: [{ ...fieldDef("x"), id: a.fieldId }] });
    expect(res.status).toBe(400);
    expect(await snapshot()).toEqual(before);
  });

  // Nest runs guards before pipes. Without this the 404s above could be a pipe rejecting a body. The same
  // malformed body from a member gets the pipe's 400, so the pipe was live and only the guard stopped B.
  it("the guard runs before body validation: malformed body is 404 for B, 400 for a member", async () => {
    const url = `/api/orgs/${a.orgId}/imports/${a.draftId}/config`;
    const bad = { config: { mappings: "not-an-array" }, extra: true };
    const denied = await b.agent.put(url).send(bad);
    expect(denied.status).toBe(404);
    expect(denied.body.message).toBe("Organization not found");
    const owner = await registerUser(t.app);
    await addMember(t.prisma, a.orgId, owner.user.id, "MEMBER");
    expect((await owner.agent.put(url).send(bad)).status).toBe(400);
  });
});
