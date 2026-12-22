import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestApp } from "./helpers/app";
import { addMember, registerUser, type TestAgent } from "./helpers/auth";
import { resetDb } from "./helpers/db";

const fields = [{ key: "email", label: "Email", type: "EMAIL", required: true, unique: false }];
const mapping = { mappings: [{ fieldKey: "email", sourceColumn: "E", transforms: [] }] };

type Org = Awaited<ReturnType<typeof setup>>;
type Case = {
  /** `fail` is a refused attempt at the action, `ok` a successful one; both resolve to the HTTP status. */
  run(o: Org): Promise<{ ok: () => Promise<number>; fail: () => Promise<number>; expected: Record<string, unknown> }>;
};

let t: Awaited<ReturnType<typeof createTestApp>>;

async function setup() {
  const owner = await registerUser(t.app, { name: "Owner" });
  const member = await registerUser(t.app, { name: "Member" });
  await addMember(t.prisma, owner.orgId, member.user.id, "MEMBER");
  const org = `/api/orgs/${owner.orgId}`;
  const ds = await owner.agent.post(`${org}/datasets`).send({ name: "Customers", fields }).expect(201);
  return { owner, member, org, datasetId: ds.body.id as string };
}

const status = (r: Promise<{ status: number }>) => r.then((x) => x.status);
const seedImport = (o: Org, status: "DRAFT" | "COMPLETED") =>
  t.prisma.import.create({
    data: { orgId: o.owner.orgId, datasetId: o.datasetId, createdById: o.owner.user.id, status, fileKey: "k", fileName: `${status}.csv`, fileSize: 1, headers: [], rowCount: 0 },
  });

const cases: [string, Case][] = [
  [
    "member.role_changed",
    {
      async run(o) {
        return {
          ok: () => status(o.owner.agent.patch(`${o.org}/members/${o.member.user.id}`).send({ role: "ADMIN" })),
          fail: () => status(o.member.agent.patch(`${o.org}/members/${o.owner.user.id}`).send({ role: "MEMBER" })),
          expected: { targetType: "member", targetId: o.member.user.id, meta: { oldRole: "MEMBER", newRole: "ADMIN" } },
        };
      },
    },
  ],
  [
    "member.removed",
    {
      async run(o) {
        return {
          ok: () => status(o.owner.agent.delete(`${o.org}/members/${o.member.user.id}`)),
          fail: () => status(o.owner.agent.delete(`${o.org}/members/${o.owner.user.id}`)), // last owner
          expected: { targetType: "member", targetId: o.member.user.id, meta: { role: "MEMBER" } },
        };
      },
    },
  ],
  [
    "invitation.created",
    {
      async run(o) {
        const invite = (agent: TestAgent, email: string) => status(agent.post(`${o.org}/invitations`).send({ email, role: "MEMBER" }));
        return {
          ok: () => invite(o.owner.agent, "new@example.com"),
          fail: () => invite(o.owner.agent, o.member.user.email), // already a member
          expected: { targetType: "invitation", meta: { email: "new@example.com", role: "MEMBER" } },
        };
      },
    },
  ],
  [
    "invitation.revoked",
    {
      async run(o) {
        const res = await o.owner.agent.post(`${o.org}/invitations`).send({ email: "gone@example.com", role: "MEMBER" }).expect(201);
        await t.prisma.auditEvent.deleteMany(); // only the revoke is under test
        const id = res.body.invitation.id as string;
        return {
          ok: () => status(o.owner.agent.delete(`${o.org}/invitations/${id}`)),
          fail: () => status(o.owner.agent.delete(`${o.org}/invitations/${randomUUID()}`)),
          expected: { targetType: "invitation", targetId: id, meta: { email: "gone@example.com", role: "MEMBER" } },
        };
      },
    },
  ],
  [
    "dataset.deleted",
    {
      async run(o) {
        const busy = await o.owner.agent.post(`${o.org}/datasets`).send({ name: "Busy", fields }).expect(201);
        await t.prisma.import.create({
          data: { orgId: o.owner.orgId, datasetId: busy.body.id, createdById: o.owner.user.id, status: "PROCESSING", fileKey: "k", fileName: "f.csv", fileSize: 1, headers: [], rowCount: 0 },
        });
        return {
          ok: () => status(o.owner.agent.delete(`${o.org}/datasets/${o.datasetId}`)),
          fail: () => status(o.owner.agent.delete(`${o.org}/datasets/${busy.body.id}`)), // DATASET_BUSY
          expected: { targetType: "dataset", targetId: o.datasetId, meta: { name: "Customers" } },
        };
      },
    },
  ],
  [
    "template.deleted",
    {
      async run(o) {
        const url = `${o.org}/datasets/${o.datasetId}/templates`;
        const tpl = await o.member.agent.post(url).send({ name: "Monthly", config: mapping }).expect(201);
        return {
          ok: () => status(o.member.agent.delete(`${url}/${tpl.body.id}`)),
          fail: () => status(o.member.agent.delete(`${url}/${randomUUID()}`)),
          expected: { targetType: "template", targetId: tpl.body.id, actorId: o.member.user.id, meta: { name: "Monthly" } },
        };
      },
    },
  ],
  [
    "import.draft_deleted",
    {
      async run(o) {
        const draft = await seedImport(o, "DRAFT");
        const done = await seedImport(o, "COMPLETED");
        return {
          ok: () => status(o.owner.agent.delete(`${o.org}/imports/${draft.id}`)),
          fail: () => status(o.owner.agent.delete(`${o.org}/imports/${done.id}`)), // not a draft
          expected: { targetType: "import", targetId: draft.id, meta: { fileName: "DRAFT.csv" } },
        };
      },
    },
  ],
];

describe("audit log (C4)", () => {
  beforeAll(async () => {
    t = await createTestApp();
  });
  beforeEach(() => resetDb(t.prisma));
  afterAll(() => t.close());

  it.each(cases)("%s: a refused action writes nothing, a successful one writes one row", async (action, c) => {
    const o = await setup();
    const { ok, fail, expected } = await c.run(o);

    expect(await fail()).toBeGreaterThanOrEqual(400);
    expect(await t.prisma.auditEvent.count()).toBe(0);

    expect(await ok()).toBeLessThan(300);
    const rows = await t.prisma.auditEvent.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ orgId: o.owner.orgId, actorId: o.owner.user.id, action, targetId: expect.any(String), ...expected });
  });
});
