import type { Readable } from "node:stream";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { config } from "../src/config";
import { StorageService } from "../src/storage/storage.service";
import { createTestApp } from "./helpers/app";
import { registerUser, type TestAgent } from "./helpers/auth";
import { resetDb } from "./helpers/db";

const fields = [
  { key: "email", label: "Email", type: "EMAIL", required: true, unique: true },
  { key: "age", label: "Age", type: "NUMBER", required: false, unique: false },
];
const trim = { type: "TRIM" };
const goodConfig = {
  mappings: [
    { fieldKey: "email", sourceColumn: "E-mail", transforms: [trim, { type: "LOWERCASE" }] },
    { fieldKey: "age", sourceColumn: "Age", transforms: [trim, { type: "STRING_TO_NUMBER" }] },
  ],
};
const csv = 'E-mail,Age\n" Ann@X.com "," 1,200 "\nbob@,7\ncid@x.com,\n';

describe("import drafts: config and preview", () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;

  beforeAll(async () => {
    t = await createTestApp();
  });
  beforeEach(() => resetDb(t.prisma));
  afterEach(() => vi.restoreAllMocks());
  afterAll(() => t.close());

  async function draft(body = csv, dsFields: object[] = fields) {
    const owner = await registerUser(t.app);
    const ds = await owner.agent.post(`/api/orgs/${owner.orgId}/datasets`).send({ name: "Customers", fields: dsFields }).expect(201);
    const up = await owner.agent
      .post(`/api/orgs/${owner.orgId}/imports`)
      .field("datasetId", ds.body.id)
      .attach("file", Buffer.from(body), "people.csv")
      .expect(201);
    const url = `/api/orgs/${owner.orgId}/imports/${up.body.id}`;
    return { ...owner, id: up.body.id as string, url };
  }

  const putConfig = (agent: TestAgent, url: string, config: unknown) => agent.put(`${url}/config`).send({ config });

  it("saves a valid config on a DRAFT", async () => {
    const { agent, url, id } = await draft();
    const res = await putConfig(agent, url, goodConfig).expect(200);
    expect(res.body).toMatchObject({ id, status: "DRAFT", config: goodConfig });
    expect((await t.prisma.import.findUniqueOrThrow({ where: { id } })).config).toEqual(goodConfig);
  });

  it("detail carries the suggested mapping until a config is saved", async () => {
    const { agent, url } = await draft();
    const fresh = await agent.get(url).expect(200);
    expect(fresh.body.config).toBeNull();
    expect(fresh.body.suggestedConfig).toEqual({
      mappings: [
        { fieldKey: "email", sourceColumn: "E-mail", transforms: expect.any(Array) },
        { fieldKey: "age", sourceColumn: "Age", transforms: expect.any(Array) },
      ],
    });
    await putConfig(agent, url, goodConfig).expect(200);
    const saved = await agent.get(url).expect(200);
    expect(saved.body.config).toEqual(goodConfig);
    expect(saved.body).not.toHaveProperty("suggestedConfig");
  });

  it("unmapped required field is 400 INVALID_CONFIG listing the field", async () => {
    const { agent, url } = await draft();
    const res = await putConfig(agent, url, { mappings: [goodConfig.mappings[1]] }).expect(400);
    expect(res.body).toMatchObject({ code: "INVALID_CONFIG" });
    expect(res.body.details).toEqual([expect.stringContaining('"email"')]);
  });

  it("reports unknown field (constructor), missing column and a field mapped twice", async () => {
    const { agent, url } = await draft();
    const res = await putConfig(agent, url, {
      mappings: [
        goodConfig.mappings[0],
        { fieldKey: "constructor", sourceColumn: "Age", transforms: [] },
        { fieldKey: "age", sourceColumn: "Nope", transforms: [] },
        { fieldKey: "age", sourceColumn: "Age", transforms: [] },
      ],
    }).expect(400);
    expect(res.body.code).toBe("INVALID_CONFIG");
    expect(res.body.details).toEqual([
      expect.stringMatching(/unknown field "constructor"/i),
      expect.stringMatching(/"Nope".*not in the file/),
      expect.stringMatching(/"age".*more than once/),
    ]);
  });

  const many = <T>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));
  it.each([
    ["101 mappings", { mappings: many(101, (i) => ({ fieldKey: `f${i}`, sourceColumn: null, transforms: [] })) }],
    ["11 transforms", { mappings: [{ fieldKey: "email", sourceColumn: "E-mail", transforms: many(11, () => trim) }] }],
    ["fieldKey over 200 chars", { mappings: [{ fieldKey: "a".repeat(201), sourceColumn: null, transforms: [] }] }],
    ["sourceColumn over 200 chars", { mappings: [{ fieldKey: "email", sourceColumn: "a".repeat(201), transforms: [] }] }],
    ["PARSE_DATE format not in the enum", { mappings: [{ fieldKey: "age", sourceColumn: "Age", transforms: [{ type: "PARSE_DATE", format: "YY" }] }] }],
    ["unknown transform", { mappings: [{ fieldKey: "age", sourceColumn: "Age", transforms: [{ type: "EVAL" }] }] }],
    ["extra key on a mapping", { mappings: [{ fieldKey: "age", sourceColumn: "Age", transforms: [], x: 1 }] }],
    ["extra key on a transform", { mappings: [{ fieldKey: "age", sourceColumn: "Age", transforms: [{ type: "TRIM", format: "YYYY-MM-DD" }] }] }],
    ["extra key on the config", { ...goodConfig, extra: true }],
    ["missing mappings", {}],
    ["NUL in fieldKey", { mappings: [{ fieldKey: "a\u0000b", sourceColumn: null, transforms: [] }] }],
    ["lone surrogate in sourceColumn", { mappings: [{ fieldKey: "email", sourceColumn: "E\uD800", transforms: [] }] }],
  ])("%s is 400 VALIDATION_FAILED", async (_, config) => {
    const { agent, url } = await draft();
    const res = await putConfig(agent, url, config).expect(400);
    expect(res.body.code).toBe("VALIDATION_FAILED");
    expect(res.body.details).toEqual({ issues: expect.arrayContaining([{ path: expect.stringMatching(/^config/), message: expect.any(String), code: expect.any(String) }]) });
  });

  it("rejects extra keys on the body", async () => {
    const { agent, url } = await draft();
    await agent.put(`${url}/config`).send({ config: goodConfig, status: "PENDING" }).expect(400);
  });

  it("config on a PENDING import is 409 INVALID_STATE", async () => {
    const { agent, url, id } = await draft();
    await t.prisma.import.update({ where: { id }, data: { status: "PENDING" } });
    const res = await putConfig(agent, url, goodConfig).expect(409);
    expect(res.body.code).toBe("INVALID_STATE");
  });

  it("saving config on VALIDATED resets it to DRAFT and clears validation results", async () => {
    const { agent, url, id } = await draft();
    await t.prisma.import.update({
      where: { id },
      data: { status: "VALIDATED", validRows: 2, invalidRows: 1, processedRows: 3, validatedAt: new Date() },
    });
    await t.prisma.importRowError.create({
      data: { importId: id, rowNumber: 3, sourceColumn: "E-mail", fieldKey: "email", errorType: "INVALID_EMAIL", message: "x", phase: "VALIDATION" },
    });
    await putConfig(agent, url, goodConfig).expect(200);
    const imp = await t.prisma.import.findUniqueOrThrow({ where: { id } });
    expect(imp).toMatchObject({ status: "DRAFT", validRows: 0, invalidRows: 0, processedRows: 0, validatedAt: null });
    expect(await t.prisma.importRowError.count({ where: { importId: id } })).toBe(0);
  });

  it("preview returns transformed values and per-row errors", async () => {
    const { agent, url } = await draft();
    const res = await agent.post(`${url}/preview`).send({ config: goodConfig }).expect(200);
    expect(res.body).toEqual({
      rows: [
        { rowNumber: 2, cells: [" Ann@X.com ", " 1,200 "], values: { email: "ann@x.com", age: 1200 }, errors: [] },
        {
          rowNumber: 3,
          cells: ["bob@", "7"],
          values: { age: 7 },
          errors: [{ rowNumber: 3, sourceColumn: "E-mail", fieldKey: "email", errorType: "INVALID_EMAIL", message: '"bob@" is not a valid email address' }],
        },
        { rowNumber: 4, cells: ["cid@x.com", ""], values: { email: "cid@x.com", age: null }, errors: [] },
      ],
    });
  });

  it("preview stops after 20 rows, aborts the S3 read and truncates long values and cells", async () => {
    const long = "y".repeat(5000);
    const body = `E-mail,Age\n${many(20_000, (i) => `u${i}@x.com${i === 0 ? long : ""},${i}`).join("\n")}\n`;
    const note = { key: "note", label: "Note", type: "STRING", required: false, unique: false };
    const { agent, url } = await draft(body, [...fields, note]);
    const cfg = { mappings: [...goodConfig.mappings, { fieldKey: "note", sourceColumn: "E-mail", transforms: [] }] };
    const storage = t.app.get(StorageService);
    const real = storage.getStream.bind(storage);
    let stream: Readable | undefined;
    vi.spyOn(storage, "getStream").mockImplementation(async (key) => (stream = await real(key)));

    const res = await agent.post(`${url}/preview`).send({ config: cfg }).expect(200);
    expect(res.body.rows).toHaveLength(20);
    expect(res.body.rows.at(-1).rowNumber).toBe(21);
    expect(res.body.rows[0].values.note).toHaveLength(1000);
    expect(res.body.rows[0].cells[0]).toHaveLength(1000);
    expect(res.body.rows[0].errors[0].errorType).toBe("INVALID_EMAIL"); // over 254 chars
    expect(stream!.destroyed).toBe(true);
    expect(stream!.readableEnded).toBe(false);
  });

  it("preview is rate limited per user", async () => {
    const { agent, url } = await draft();
    const other = await draft();
    const saved = config.previewRateLimit;
    config.previewRateLimit = 2;
    try {
      for (let i = 0; i < 2; i++) await agent.post(`${url}/preview`).send({ config: goodConfig }).expect(200);
      await agent.post(`${url}/preview`).send({ config: goodConfig }).expect(429);
      await other.agent.post(`${other.url}/preview`).send({ config: goodConfig }).expect(200); // keyed by user
    } finally {
      config.previewRateLimit = saved;
    }
  });

  it("preview validates the body", async () => {
    const { agent, url } = await draft();
    await agent.post(`${url}/preview`).send({ config: { mappings: "x" } }).expect(400);
  });

  it("another org's import is 404 for config and preview", async () => {
    const a = await draft();
    const b = await registerUser(t.app);
    const foreign = `/api/orgs/${b.orgId}/imports/${a.id}`;
    expect((await putConfig(b.agent, foreign, goodConfig).expect(404)).body.code).toBe("NOT_FOUND");
    await b.agent.post(`${foreign}/preview`).send({ config: goodConfig }).expect(404);
    await putConfig(b.agent, a.url, goodConfig).expect(404); // not a member of a's org
    expect((await t.prisma.import.findUniqueOrThrow({ where: { id: a.id } })).config).toBeNull();
  });
});
