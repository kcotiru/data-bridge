import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ImportStatus } from "../src/generated/prisma/client";
import { createTestApp } from "./helpers/app";
import { addMember, registerUser } from "./helpers/auth";
import { resetDb } from "./helpers/db";

const fields = [
  { key: "email", label: "Email", type: "EMAIL", required: true, unique: true },
  { key: "age", label: "Age", type: "NUMBER", required: false, unique: false },
];

describe("datasets", () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;

  beforeAll(async () => {
    t = await createTestApp();
  });
  beforeEach(() => resetDb(t.prisma));
  afterAll(() => t.close());

  async function withDataset() {
    const owner = await registerUser(t.app);
    const base = `/api/orgs/${owner.orgId}/datasets`;
    const res = await owner.agent.post(base).send({ name: "Customers", fields }).expect(201);
    return { ...owner, base, ds: res.body, url: `${base}/${res.body.id}` };
  }

  function addImport(orgId: string, datasetId: string, createdById: string, status: ImportStatus, createdAt?: Date) {
    return t.prisma.import.create({
      data: { orgId, datasetId, createdById, status, fileKey: "k", fileName: "f.csv", fileSize: 1, headers: [], rowCount: 0, createdAt },
    });
  }

  it("create, list, get, rename, edit fields, delete", async () => {
    const { agent, base, url, ds } = await withDataset();
    expect(ds).toMatchObject({ name: "Customers", recordCount: 0, locked: { hasRecords: false, hasActiveImport: false, activeImports: [] } });
    expect(ds.fields.map((f: { key: string; position: number }) => [f.key, f.position])).toEqual([["email", 0], ["age", 1]]);

    const list = await agent.get(base).expect(200);
    expect(list.body).toEqual([
      { id: ds.id, name: "Customers", description: null, fieldCount: 2, recordCount: 0, updatedAt: expect.any(String) },
    ]);

    const patched = await agent.patch(url).send({ name: "Clients", description: "B2B", version: 0 }).expect(200);
    expect(patched.body).toMatchObject({ name: "Clients", description: "B2B" });

    const [email, age] = ds.fields;
    const put = await agent
      .put(`${url}/fields`)
      .send({ fields: [{ ...pick(age), type: "STRING" }, { key: "city", label: "City", type: "STRING", required: true, unique: false }], version: 1 })
      .expect(200);
    expect(put.body.fields.map((f: { id: string; key: string; type: string }) => [f.key, f.type])).toEqual([["age", "STRING"], ["city", "STRING"]]);
    expect(put.body.fields[0].id).toBe(age.id);
    expect(await t.prisma.datasetField.count({ where: { id: email.id } })).toBe(0);

    await agent.delete(url).expect(204);
    await agent.get(url).expect(404);
  });

  it("swapping two field keys succeeds when unlocked", async () => {
    const { agent, url, ds } = await withDataset();
    const [email, age] = ds.fields;
    const res = await agent
      .put(`${url}/fields`)
      .send({ fields: [{ ...pick(email), key: "age" }, { ...pick(age), key: "email" }], version: 0 })
      .expect(200);
    expect(res.body.fields.map((f: { id: string; key: string }) => [f.id, f.key])).toEqual([[email.id, "age"], [age.id, "email"]]);
  });

  it("MEMBER cannot create (403) but can read", async () => {
    const { base, url, orgId } = await withDataset();
    const member = await registerUser(t.app);
    await addMember(t.prisma, orgId, member.user.id, "MEMBER");
    await member.agent.post(base).send({ name: "X", fields }).expect(403);
    await member.agent.put(`${url}/fields`).send({ fields }).expect(403);
    await member.agent.delete(url).expect(403);
    await member.agent.get(url).expect(200);
  });

  it("duplicate key in fields is 400", async () => {
    const owner = await registerUser(t.app);
    const res = await owner.agent
      .post(`/api/orgs/${owner.orgId}/datasets`)
      .send({ name: "D", fields: [fields[0], { ...fields[1], key: "email" }] })
      .expect(400);
    expect(res.body.code).toBe("VALIDATION_FAILED");
  });

  it("rejects bad input: no fields, bad key, unknown property, unknown field id", async () => {
    const { agent, base, url } = await withDataset();
    await agent.post(base).send({ name: "D", fields: [] }).expect(400);
    await agent.post(base).send({ name: "D", fields: [{ ...fields[0], key: "Email" }] }).expect(400);
    await agent.post(base).send({ name: "D", fields, extra: 1 }).expect(400);
    const stale = await agent.put(`${url}/fields`).send({ fields: [{ ...fields[0], id: randomUUID() }], version: 0 }).expect(400);
    expect(stale.body).toMatchObject({ code: "VALIDATION_FAILED", details: { reason: "UNKNOWN_FIELD_ID" } });
  });

  it("name taken is 409 NAME_TAKEN on create and rename", async () => {
    const { agent, base, url } = await withDataset();
    expect((await agent.post(base).send({ name: "Customers", fields }).expect(409)).body.code).toBe("NAME_TAKEN");
    await agent.post(base).send({ name: "Other", fields }).expect(201);
    expect((await agent.patch(url).send({ name: "Other", version: 0 }).expect(409)).body.code).toBe("NAME_TAKEN");
  });

  it("type change while an import is VALIDATED is 409 SCHEMA_LOCKED; relabel still works", async () => {
    const { agent, url, ds, orgId, user } = await withDataset();
    const imp = await addImport(orgId, ds.id, user.id, "VALIDATED");
    const [email, age] = ds.fields;

    expect((await agent.get(url).expect(200)).body.locked).toEqual({
      hasRecords: false,
      hasActiveImport: true,
      activeImports: [{ id: imp.id, status: "VALIDATED", fileName: "f.csv", createdAt: imp.createdAt.toISOString() }],
    });
    const res = await agent
      .put(`${url}/fields`)
      .send({ fields: [pick(email), { ...pick(age), type: "STRING" }], version: 0 })
      .expect(409);
    expect(res.body).toMatchObject({ code: "SCHEMA_LOCKED", message: expect.stringMatching(/import/), details: { reason: "IMPORT_IN_PROGRESS" } });

    await agent.put(`${url}/fields`).send({ fields: [pick(age), { ...pick(email), label: "Mail" }], version: 0 }).expect(200);
  });

  it("activeImports: only schema-locking imports of this dataset (org filter is defense in depth), newest first, at most 5", async () => {
    const { agent, base, url, ds, orgId, user } = await withDataset();
    const at = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s));
    const draft = await addImport(orgId, ds.id, user.id, "VALIDATED", at(10));
    const failed = await addImport(orgId, ds.id, user.id, "FAILED", at(20));
    for (const status of ["DRAFT", "COMPLETED", "CANCELLED"] as const) await addImport(orgId, ds.id, user.id, status, at(30));
    // Same org, other dataset; and another org's dataset.
    const sibling = await agent.post(base).send({ name: "Other", fields }).expect(201);
    await addImport(orgId, sibling.body.id, user.id, "VALIDATED", at(40));
    const other = await registerUser(t.app);
    const foreign = await other.agent.post(`/api/orgs/${other.orgId}/datasets`).send({ name: "Theirs", fields }).expect(201);
    await addImport(other.orgId, foreign.body.id, other.user.id, "PROCESSING", at(50));

    const locked = (await agent.get(url).expect(200)).body.locked;
    expect(locked.hasActiveImport).toBe(true);
    expect(locked.activeImports.map((i: { id: string; status: string }) => [i.id, i.status])).toEqual([
      [failed.id, "FAILED"],
      [draft.id, "VALIDATED"],
    ]);

    for (let s = 0; s < 4; s++) await addImport(orgId, ds.id, user.id, "PENDING", at(60 + s));
    const capped = (await agent.get(url).expect(200)).body.locked.activeImports;
    expect(capped).toHaveLength(5);
    expect(capped.map((i: { status: string }) => i.status)).toEqual(["PENDING", "PENDING", "PENDING", "PENDING", "FAILED"]);
  });

  it("PATCH and fields PUT need the loaded version: a fresh one bumps it, a stale one is 409 STALE_DATASET", async () => {
    const { agent, url, ds } = await withDataset();
    expect(ds.version).toBe(0);
    const patched = await agent.patch(url).send({ name: "Clients", version: 0 }).expect(200);
    expect(patched.body.version).toBe(1);
    const stalePatch = await agent.patch(url).send({ name: "Stale", version: 0 }).expect(409);
    expect(stalePatch.body.code).toBe("STALE_DATASET");

    const next = { fields: ds.fields.map(pick).map((f: ReturnType<typeof pick>) => ({ ...f, label: `${f.label}!` })) };
    const put = await agent.put(`${url}/fields`).send({ ...next, version: 1 }).expect(200);
    expect(put.body.version).toBe(2);
    const stalePut = await agent.put(`${url}/fields`).send({ ...next, version: 1 }).expect(409);
    expect(stalePut.body.code).toBe("STALE_DATASET");

    const now = (await agent.get(url).expect(200)).body;
    expect(now).toMatchObject({ name: "Clients", version: 2 });
    expect(now.fields[0].label).toBe("Email!");
    await agent.patch(url).send({ name: "NoVersion" }).expect(400);
    await agent.put(`${url}/fields`).send(next).expect(400);
  });

  it("lock banner list: Owners see every locking import, a MEMBER sees only their own drafts plus confirmed ones", async () => {
    const { agent, url, ds, orgId, user } = await withDataset();
    const member = await registerUser(t.app);
    await addMember(t.prisma, orgId, member.user.id, "MEMBER");
    const at = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s));
    const ownerDraft = await addImport(orgId, ds.id, user.id, "VALIDATED", at(1));
    const memberDraft = await addImport(orgId, ds.id, member.user.id, "VALIDATED", at(2));
    const pending = await addImport(orgId, ds.id, user.id, "PENDING", at(3));
    const ids = (body: { locked: { activeImports: { id: string }[] } }) => body.locked.activeImports.map((i) => i.id);

    const asMember = (await member.agent.get(url).expect(200)).body;
    expect(ids(asMember)).toEqual([pending.id, memberDraft.id]);
    expect(asMember.locked.hasActiveImport).toBe(true);
    const asOwner = (await agent.get(url).expect(200)).body;
    expect(ids(asOwner)).toEqual([pending.id, memberDraft.id, ownerDraft.id]);
  });

  it("records lock reasons carry codes: delete and new required field", async () => {
    const { agent, url, ds, orgId } = await withDataset();
    await t.prisma.record.create({ data: { orgId, datasetId: ds.id, importId: randomUUID(), rowNumber: 1, data: {} } });
    const [email, age] = ds.fields;
    const del = await agent.put(`${url}/fields`).send({ fields: [pick(email)], version: 0 }).expect(409);
    expect(del.body).toMatchObject({ code: "SCHEMA_LOCKED", details: { reason: "RECORDS_FIELD_DELETE" } });
    const add = await agent
      .put(`${url}/fields`)
      .send({ fields: [pick(email), pick(age), { key: "city", label: "City", type: "STRING", required: true, unique: false }], version: 0 })
      .expect(409);
    expect(add.body.details).toEqual({ reason: "RECORDS_NEW_FIELD_RULES" });
  });

  it("delete with a PROCESSING import is 409 DATASET_BUSY", async () => {
    const { agent, url, ds, orgId, user } = await withDataset();
    await addImport(orgId, ds.id, user.id, "PROCESSING");
    expect((await agent.delete(url).expect(409)).body.code).toBe("DATASET_BUSY");
  });

  it("delete with a VALIDATED import succeeds and cascades (spec section 7)", async () => {
    const { agent, url, ds, orgId, user } = await withDataset();
    await addImport(orgId, ds.id, user.id, "VALIDATED");
    await agent.delete(url).expect(204);
    expect(await t.prisma.import.count()).toBe(0);
  });

  it("records pagination: total from recordCount, newest first, pageSize cap, 10k-row offset window", async () => {
    const { agent, url, ds, orgId } = await withDataset();
    const importId = randomUUID();
    const t0 = Date.now();
    await t.prisma.record.createMany({
      data: Array.from({ length: 120 }, (_, i) => ({
        orgId,
        datasetId: ds.id,
        importId,
        rowNumber: i + 1,
        data: { email: `u${i}@x.io` },
        createdAt: new Date(t0 + i * 1000),
      })),
    });
    // The import job maintains Dataset.recordCount (Task 11); set it as that job would.
    await t.prisma.dataset.update({ where: { id: ds.id }, data: { recordCount: 120 } });

    const p2 = await agent.get(`${url}/records?page=2&pageSize=50`).expect(200);
    expect(p2.body).toMatchObject({ total: 120, page: 2, pageSize: 50 });
    expect(p2.body.items).toHaveLength(50);
    expect(p2.body.items[0]).toEqual({ id: expect.any(String), rowNumber: 70, importId, data: { email: "u69@x.io" }, createdAt: expect.any(String) });

    const def = await agent.get(`${url}/records`).expect(200);
    expect(def.body).toMatchObject({ page: 1, pageSize: 50 });
    expect(def.body.items[0].rowNumber).toBe(120);

    await agent.get(`${url}/records?pageSize=101`).expect(400);
    await agent.get(`${url}/records?page=0`).expect(400);
    await agent.get(`${url}/records?page=200&pageSize=50`).expect(200); // offset 9950
    const deep = await agent.get(`${url}/records?page=201&pageSize=50`).expect(400); // offset 10000
    expect(deep.body.code).toBe("VALIDATION_FAILED");
    expect((await agent.get(url).expect(200)).body).toMatchObject({ recordCount: 120, locked: { hasRecords: true } });
  });

  it("another org's dataset is 404 on every dataset route", async () => {
    const { url } = await withDataset();
    const other = await registerUser(t.app);
    const foreign = url.replace(/orgs\/[^/]+/, `orgs/${other.orgId}`);
    await other.agent.get(foreign).expect(404);
    await other.agent.patch(foreign).send({ name: "Mine", version: 0 }).expect(404);
    await other.agent.put(`${foreign}/fields`).send({ fields, version: 0 }).expect(404);
    await other.agent.get(`${foreign}/records`).expect(404);
    await other.agent.delete(foreign).expect(404);
  });
});

function pick(f: { id: string; key: string; label: string; type: string; required: boolean; unique: boolean }) {
  return { id: f.id, key: f.key, label: f.label, type: f.type, required: f.required, unique: f.unique };
}
