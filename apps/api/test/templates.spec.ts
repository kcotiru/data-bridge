import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestApp } from "./helpers/app";
import { addMember, registerUser } from "./helpers/auth";
import { resetDb } from "./helpers/db";

const fields = [{ key: "email", label: "Email", type: "EMAIL", required: true, unique: true }];
const config = { mappings: [{ fieldKey: "email", sourceColumn: "E-mail", transforms: [{ type: "TRIM" }] }] };

describe("mapping templates", () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;

  beforeAll(async () => {
    t = await createTestApp();
  });
  beforeEach(() => resetDb(t.prisma));
  afterAll(() => t.close());

  async function withDataset(name = "Customers") {
    const owner = await registerUser(t.app);
    const ds = await owner.agent.post(`/api/orgs/${owner.orgId}/datasets`).send({ name, fields }).expect(201);
    return { ...owner, datasetId: ds.body.id as string, url: `/api/orgs/${owner.orgId}/datasets/${ds.body.id}/templates` };
  }

  it("create, list, duplicate name, delete", async () => {
    const { agent, url } = await withDataset();
    const created = await agent.post(url).send({ name: "  Monthly  ", config }).expect(201);
    expect(created.body).toEqual({ id: expect.any(String), name: "Monthly", config, createdAt: expect.any(String) });

    expect((await agent.post(url).send({ name: "Monthly", config }).expect(409)).body.code).toBe("NAME_TAKEN");
    await agent.post(url).send({ name: "Weekly", config }).expect(201);

    const list = await agent.get(url).expect(200);
    expect(list.body.map((x: { name: string }) => x.name)).toEqual(["Monthly", "Weekly"]);
    expect(list.body[0]).toEqual(created.body);

    await agent.delete(`${url}/${created.body.id}`).expect(204);
    await agent.delete(`${url}/${created.body.id}`).expect(404);
    expect((await agent.get(url).expect(200)).body.map((x: { name: string }) => x.name)).toEqual(["Weekly"]);
  });

  it("two concurrent creates with the same name: one 201, one 409", async () => {
    const { agent, url } = await withDataset();
    const res = await Promise.all([agent.post(url).send({ name: "Race", config }), agent.post(url).send({ name: "Race", config })]);
    expect(res.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(res.find((r) => r.status === 409)?.body.code).toBe("NAME_TAKEN");
    expect((await agent.get(url).expect(200)).body).toHaveLength(1);
  });

  it("any role can create and delete", async () => {
    const { orgId, url } = await withDataset();
    const member = await registerUser(t.app);
    await addMember(t.prisma, orgId, member.user.id, "MEMBER");
    const res = await member.agent.post(url).send({ name: "Mine", config }).expect(201);
    await member.agent.delete(`${url}/${res.body.id}`).expect(204);
  });

  it.each([
    ["empty name", { name: "   ", config }],
    ["name over 100 chars", { name: "a".repeat(101), config }],
    ["NUL in name", { name: "a\u0000b", config }],
    ["lone surrogate in name", { name: "a\uD800b", config }],
    ["bad config", { name: "x", config: { mappings: [{ fieldKey: "email", sourceColumn: null, transforms: [{ type: "PARSE_DATE", format: "x" }] }] } }],
    ["extra key", { name: "x", config, orgId: "other" }],
  ])("%s is 400", async (_, body) => {
    const { agent, url } = await withDataset();
    expect((await agent.post(url).send(body).expect(400)).body.code).toBe("VALIDATION_FAILED");
  });

  it("the same name is fine on another dataset", async () => {
    const { agent, orgId, url } = await withDataset();
    const other = await agent.post(`/api/orgs/${orgId}/datasets`).send({ name: "Other", fields }).expect(201);
    await agent.post(url).send({ name: "Monthly", config }).expect(201);
    await agent.post(`/api/orgs/${orgId}/datasets/${other.body.id}/templates`).send({ name: "Monthly", config }).expect(201);
  });

  it("another org's dataset or template is 404", async () => {
    const a = await withDataset();
    const tpl = await a.agent.post(a.url).send({ name: "Secret", config }).expect(201);
    const b = await withDataset("Theirs");

    // b's org, a's dataset
    const foreignDs = `/api/orgs/${b.orgId}/datasets/${a.datasetId}/templates`;
    await b.agent.get(foreignDs).expect(404);
    await b.agent.post(foreignDs).send({ name: "X", config }).expect(404);
    await b.agent.delete(`${foreignDs}/${tpl.body.id}`).expect(404);
    // b's org and dataset, a's template
    await b.agent.delete(`${b.url}/${tpl.body.id}`).expect(404);
    // a's org: b is not a member
    await b.agent.get(a.url).expect(404);
    await b.agent.delete(`${a.url}/${tpl.body.id}`).expect(404);

    expect((await a.agent.get(a.url).expect(200)).body).toHaveLength(1);
  });

  it("a template is scoped to its dataset within the org", async () => {
    const { agent, orgId, url } = await withDataset();
    const tpl = await agent.post(url).send({ name: "T", config }).expect(201);
    const other = await agent.post(`/api/orgs/${orgId}/datasets`).send({ name: "Other", fields }).expect(201);
    await agent.delete(`/api/orgs/${orgId}/datasets/${other.body.id}/templates/${tpl.body.id}`).expect(404);
  });
});
