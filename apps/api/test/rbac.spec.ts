import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ImportStatus, Role } from "../src/generated/prisma/client";
import { createTestApp } from "./helpers/app";
import { registerUser, type TestAgent } from "./helpers/auth";
import { resetDb } from "./helpers/db";
import { orgHashes } from "./helpers/snapshot";

// Spec section 8 RBAC matrix: one table, mirrored row by row. Each row runs once per role, as that role, in a
// fresh org, and every step must answer with the status in the table. A non-member is a 404 (isolation spec);
// a member whose role is too low is a 403 from OrgMemberGuard (@Roles) or from the service (member management).

const ROLES: Role[] = ["OWNER", "ADMIN", "MEMBER"];
const KEYS = ["owner", "owner2", "admin", "admin2", "member", "member2"] as const;
// The error code that goes with a denial status today.
const CODE: Record<number, string> = { 403: "FORBIDDEN", 409: "LAST_OWNER" };
const mapping = { mappings: [{ fieldKey: "email", sourceColumn: "Email", transforms: [{ type: "TRIM" }] }] };
const CSV = "Email\nann@x.com\n";
const fieldDef = (key: string, extra = {}) => ({ key, label: key, type: "STRING", required: false, unique: false, ...extra });

type Ctx = {
  api: (method: "get" | "post" | "put" | "patch" | "delete", path: string) => ReturnType<TestAgent["get"]>;
  me: string; // the acting user's id
  orgId: string;
  org: string; // /api/orgs/:orgId
  datasetId: string;
  bareDatasetId: string; // no imports and no records, so field edits are never schema-locked
  draftId: string;
  pendingId: string;
  failedId: string;
  validatedId: string;
  templateId: string;
  inviteMemberId: string; // pending MEMBER invitation
  inviteOwnerId: string; // pending OWNER invitation
  ids: Record<(typeof KEYS)[number], string>; // user ids
};
type Step = { name: string; call: (c: Ctx) => ReturnType<TestAgent["get"]>; OWNER: number; ADMIN: number; MEMBER: number };
type Matrix = { row: string; lastOwnerOnly?: true; steps: Step[] };

const step = (name: string, call: Step["call"], OWNER: number, ADMIN: number, MEMBER: number): Step => ({ name, call, OWNER, ADMIN, MEMBER });
const same = (name: string, call: Step["call"], status: number) => step(name, call, status, status, status);
const mail = () => `${randomUUID()}@example.com`;
const invite = (role: Role) => (c: Ctx) => c.api("post", `${c.org}/invitations`).send({ email: mail(), role });

const MATRIX: Matrix[] = [
  {
    row: "View datasets, records, imports, dashboard",
    steps: [
      same("GET datasets", (c) => c.api("get", `${c.org}/datasets`), 200),
      same("GET dataset", (c) => c.api("get", `${c.org}/datasets/${c.datasetId}`), 200),
      same("GET records", (c) => c.api("get", `${c.org}/datasets/${c.datasetId}/records`), 200),
      same("GET imports", (c) => c.api("get", `${c.org}/imports`), 200),
      same("GET import", (c) => c.api("get", `${c.org}/imports/${c.draftId}`), 200),
      same("GET import errors", (c) => c.api("get", `${c.org}/imports/${c.draftId}/errors`), 200),
      same("GET dashboard", (c) => c.api("get", `${c.org}/dashboard`), 200),
    ],
  },
  {
    row: "Run imports, create/use mapping templates, cancel/retry imports",
    steps: [
      same("POST upload", (c) => c.api("post", `${c.org}/imports`).field("datasetId", c.datasetId).attach("file", Buffer.from(CSV), "p.csv"), 201),
      same("PUT config", (c) => c.api("put", `${c.org}/imports/${c.draftId}/config`).send({ config: mapping }), 200),
      same("POST preview", (c) => c.api("post", `${c.org}/imports/${c.draftId}/preview`).send({ config: mapping }), 200),
      same("POST validate", (c) => c.api("post", `${c.org}/imports/${c.draftId}/validate`), 202),
      same("POST confirm", (c) => c.api("post", `${c.org}/imports/${c.validatedId}/confirm`), 202),
      same("POST cancel", (c) => c.api("post", `${c.org}/imports/${c.pendingId}/cancel`), 200),
      same("POST retry", (c) => c.api("post", `${c.org}/imports/${c.failedId}/retry`), 202),
      same("GET templates", (c) => c.api("get", `${c.org}/datasets/${c.datasetId}/templates`), 200),
      same("POST template", (c) => c.api("post", `${c.org}/datasets/${c.datasetId}/templates`).send({ name: "T2", config: mapping }), 201),
      same("DELETE template", (c) => c.api("delete", `${c.org}/datasets/${c.datasetId}/templates/${c.templateId}`), 204),
    ],
  },
  {
    row: "Delete a draft import (any role, drafts only)",
    steps: [same("DELETE draft import", (c) => c.api("delete", `${c.org}/imports/${c.draftId}`), 204)],
  },
  {
    row: "Create/edit/delete datasets and fields",
    steps: [
      step("POST dataset", (c) => c.api("post", `${c.org}/datasets`).send({ name: "New", fields: [fieldDef("a")] }), 201, 201, 403),
      step("PATCH dataset", (c) => c.api("patch", `${c.org}/datasets/${c.bareDatasetId}`).send({ name: "Renamed", version: 0 }), 200, 200, 403),
      step("PUT fields", (c) => c.api("put", `${c.org}/datasets/${c.bareDatasetId}/fields`).send({ fields: [fieldDef("a"), fieldDef("b")], version: 1 }), 200, 200, 403),
      step("DELETE dataset", (c) => c.api("delete", `${c.org}/datasets/${c.bareDatasetId}`), 204, 204, 403),
    ],
  },
  {
    row: "Rename organization",
    steps: [step("PATCH org", (c) => c.api("patch", c.org).send({ name: "Acme" }), 200, 403, 403)],
  },
  {
    row: "Invite OWNER",
    steps: [
      step("POST invitation as OWNER", invite("OWNER"), 201, 403, 403),
      step("DELETE OWNER invitation", (c) => c.api("delete", `${c.org}/invitations/${c.inviteOwnerId}`), 204, 403, 403),
    ],
  },
  {
    row: "Invite ADMIN or MEMBER, list/revoke invitations",
    steps: [
      step("POST invitation as ADMIN", invite("ADMIN"), 201, 201, 403),
      step("POST invitation as MEMBER", invite("MEMBER"), 201, 201, 403),
      step("GET invitations", (c) => c.api("get", `${c.org}/invitations`), 200, 200, 403),
      step("DELETE MEMBER invitation", (c) => c.api("delete", `${c.org}/invitations/${c.inviteMemberId}`), 204, 204, 403),
    ],
  },
  {
    row: "Change roles: an OWNER's role",
    steps: [step("PATCH OWNER to ADMIN", (c) => c.api("patch", `${c.org}/members/${c.ids.owner2}`).send({ role: "ADMIN" }), 200, 403, 403)],
  },
  {
    row: "Change roles: an ADMIN's role",
    steps: [step("PATCH ADMIN to MEMBER", (c) => c.api("patch", `${c.org}/members/${c.ids.admin2}`).send({ role: "MEMBER" }), 200, 200, 403)],
  },
  {
    row: "Change roles: a MEMBER's role",
    steps: [step("PATCH MEMBER to ADMIN", (c) => c.api("patch", `${c.org}/members/${c.ids.member2}`).send({ role: "ADMIN" }), 200, 200, 403)],
  },
  {
    row: "Change roles: promote to OWNER",
    steps: [step("PATCH MEMBER to OWNER", (c) => c.api("patch", `${c.org}/members/${c.ids.member2}`).send({ role: "OWNER" }), 200, 403, 403)],
  },
  {
    row: "Remove members: an OWNER",
    steps: [step("DELETE OWNER", (c) => c.api("delete", `${c.org}/members/${c.ids.owner2}`), 204, 403, 403)],
  },
  {
    row: "Remove members: an ADMIN",
    steps: [step("DELETE ADMIN", (c) => c.api("delete", `${c.org}/members/${c.ids.admin2}`), 204, 204, 403)],
  },
  {
    row: "Remove members: a MEMBER",
    steps: [step("DELETE MEMBER", (c) => c.api("delete", `${c.org}/members/${c.ids.member2}`), 204, 204, 403)],
  },
  {
    row: "Last OWNER can't be demoted or removed",
    lastOwnerOnly: true,
    steps: [
      step("PATCH sole OWNER to MEMBER", (c) => c.api("patch", `${c.org}/members/${c.ids.owner}`).send({ role: "MEMBER" }), 409, 403, 403),
      step("DELETE sole OWNER", (c) => c.api("delete", `${c.org}/members/${c.ids.owner}`), 409, 403, 403),
    ],
  },
  {
    row: "Leave an organization",
    steps: [step("DELETE self", (c) => c.api("delete", `${c.org}/members/${c.me}`), 204, 204, 204)],
  },
  {
    row: "Leave an organization as the last OWNER",
    lastOwnerOnly: true,
    steps: [step("DELETE self", (c) => c.api("delete", `${c.org}/members/${c.me}`), 409, 204, 204)],
  },
];

describe("RBAC matrix (spec section 8)", () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  type U = { agent: TestAgent; id: string };
  const users = {} as Record<(typeof KEYS)[number], U>;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDb(t.prisma);
    // Six users once; each test builds its own org around them, so no test sees another's data.
    for (const k of KEYS) {
      const u = await registerUser(t.app);
      users[k] = { agent: u.agent, id: u.user.id };
    }
  });
  afterAll(() => t.close());

  async function newOrg(role: Role, lastOwnerOnly: boolean): Promise<Ctx> {
    const org = await t.prisma.organization.create({ data: { name: "RBAC" } });
    const roles: Record<keyof typeof users, Role> = { owner: "OWNER", owner2: "OWNER", admin: "ADMIN", admin2: "ADMIN", member: "MEMBER", member2: "MEMBER" };
    for (const [k, r] of Object.entries(roles) as [keyof typeof users, Role][]) {
      if (lastOwnerOnly && k.endsWith("2")) continue;
      await t.prisma.membership.create({ data: { orgId: org.id, userId: users[k].id, role: r } });
    }
    const base = `/api/orgs/${org.id}`;
    const owner = users.owner.agent; // seeds as OWNER whatever role is acting
    const ds = await owner.post(`${base}/datasets`).send({ name: "People", fields: [fieldDef("email", { type: "EMAIL", unique: true })] }).expect(201);
    const bare = await owner.post(`${base}/datasets`).send({ name: "Bare", fields: [fieldDef("a")] }).expect(201);
    const datasetId: string = ds.body.id;
    const up = async () =>
      (await owner.post(`${base}/imports`).field("datasetId", datasetId).attach("file", Buffer.from(CSV), "p.csv").expect(201)).body.id as string;
    const draftId = await up();
    await owner.put(`${base}/imports/${draftId}/config`).send({ config: mapping }).expect(200);
    const seed = async (status: ImportStatus) =>
      (
        await t.prisma.import.create({
          data: { orgId: org.id, datasetId, createdById: users.owner.id, fileKey: "k", fileName: "s.csv", fileSize: 1, headers: ["Email"], rowCount: 1, validRows: 1, config: mapping, status },
        })
      ).id;
    const inviteId = async (email: string, r: Role) => (await owner.post(`${base}/invitations`).send({ email, role: r }).expect(201)).body.invitation.id as string;
    const tpl = await owner.post(`${base}/datasets/${datasetId}/templates`).send({ name: "T", config: mapping }).expect(201);
    const actor = users[role.toLowerCase() as keyof typeof users];
    return {
      me: actor.id,
      orgId: org.id,
      org: base,
      api: (method, path) => actor.agent[method](path),
      datasetId,
      bareDatasetId: bare.body.id,
      draftId,
      pendingId: await seed("PENDING"),
      failedId: await seed("FAILED"),
      validatedId: await seed("VALIDATED"),
      templateId: tpl.body.id,
      inviteMemberId: await inviteId(mail(), "MEMBER"),
      inviteOwnerId: await inviteId(mail(), "OWNER"),
      ids: Object.fromEntries(Object.entries(users).map(([k, u]) => [k, u.id])) as Ctx["ids"],
    };
  }

  for (const { row, steps, lastOwnerOnly } of MATRIX) {
    describe(row, () => {
      it.each(ROLES)("%s", async (role) => {
        const c = await newOrg(role, lastOwnerOnly ?? false);
        const got: string[] = [];
        for (const s of steps) {
          const before = await orgHashes(t.prisma, c.orgId);
          const res = await s.call(c);
          got.push(`${s.name}: ${res.status} ${res.status >= 400 ? res.body.code : ""}`.trim());
          // A denied call must leave the org's rows exactly as they were.
          if (res.status >= 400) expect(await orgHashes(t.prisma, c.orgId), `${s.name} was denied but changed data`).toEqual(before);
        }
        expect(got).toEqual(steps.map((s) => `${s.name}: ${s[role]} ${CODE[s[role]] ?? ""}`.trim()));
      });
    });
  }
});
