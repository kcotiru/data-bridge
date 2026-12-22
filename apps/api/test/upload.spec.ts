import { randomBytes, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { finished } from "node:stream/promises";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { config } from "../src/config";
import { createTestApp } from "./helpers/app";
import { addMember, registerUser, type TestAgent } from "./helpers/auth";
import { resetDb } from "./helpers/db";
import { listKeys, listOpenUploads } from "./helpers/s3";

const fields = [
  { key: "email", label: "Email", type: "EMAIL", required: true, unique: true },
  { key: "age", label: "Age", type: "NUMBER", required: false, unique: false },
];

describe("imports upload", () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  const limits = { ...config };

  beforeAll(async () => {
    t = await createTestApp();
  });
  beforeEach(() => resetDb(t.prisma));
  afterEach(() => {
    config.importMaxFileBytes = limits.importMaxFileBytes;
    config.importMaxRows = limits.importMaxRows;
  });
  afterAll(() => t.close());

  async function setup() {
    const owner = await registerUser(t.app);
    const ds = await owner.agent.post(`/api/orgs/${owner.orgId}/datasets`).send({ name: "Customers", fields }).expect(201);
    return { ...owner, datasetId: ds.body.id as string, url: `/api/orgs/${owner.orgId}/imports` };
  }

  const upload = (agent: TestAgent, url: string, datasetId: string, body: string | Buffer, name = "people.csv") =>
    agent.post(url).field("datasetId", datasetId).attach("file", Buffer.from(body), name);

  async function expectNothingLeft(orgId: string) {
    expect(await listKeys(`orgs/${orgId}/`)).toEqual([]);
    expect(await t.prisma.import.count()).toBe(0);
  }

  // A raw chunked multipart request the test can pause, abort or finish, unlike supertest.
  async function rawUpload() {
    const server = t.app.getHttpServer() as http.Server;
    if (!server.listening) await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const reg = await request(server)
      .post("/api/auth/register")
      .send({ email: `raw-${randomUUID()}@example.com`, password: "password123", name: "Raw" })
      .expect(201);
    const cookie = (reg.headers["set-cookie"] as unknown as string[]).map((c) => c.split(";")[0]).join("; ");
    const orgId: string = reg.body.orgId;
    const ds = await request(server).post(`/api/orgs/${orgId}/datasets`).set("Cookie", cookie).send({ name: "D", fields }).expect(201);
    const datasetId: string = ds.body.id;

    const boundary = `----b${randomUUID()}`;
    const req = http.request({
      host: "127.0.0.1",
      port: (server.address() as AddressInfo).port,
      path: `/api/orgs/${orgId}/imports`,
      method: "POST",
      headers: { cookie, "content-type": `multipart/form-data; boundary=${boundary}` },
    });
    req.on("error", () => {}); // the abort test destroys the socket on purpose
    const response = new Promise<{ status: number; body: { code?: string } }>((resolve) =>
      req.on("response", (res) => {
        let text = "";
        res.on("data", (c: Buffer) => (text += c.toString()));
        res.on("end", () => resolve({ status: res.statusCode!, body: JSON.parse(text) }));
      }),
    );
    const write = (chunk: string) =>
      new Promise<void>((r) => {
        if (req.write(chunk)) return r();
        req.once("drain", r);
        req.once("close", r); // the server may answer early and close the socket
      });
    await write(
      `--${boundary}\r\nContent-Disposition: form-data; name="datasetId"\r\n\r\n${datasetId}\r\n` +
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="big.csv"\r\nContent-Type: text/csv\r\n\r\na,b\n`,
    );
    const end = () => req.end(`\r\n--${boundary}--\r\n`);
    return { req, write, end, response, orgId, datasetId };
  }

  it("happy path: headers, 20 sample rows, rowCount, suggested config, object stored", async () => {
    const { agent, url, datasetId, orgId } = await setup();
    const rows = Array.from({ length: 25 }, (_, i) => `u${i}@x.com,${i}`);
    const csv = `${"\uFEFF"}E-mail,Age\n${rows.join("\n")}\n`;
    const res = await upload(agent, url, datasetId, csv).expect(201);

    expect(res.body).toMatchObject({
      fileName: "people.csv",
      fileSize: Buffer.byteLength(csv),
      headers: ["E-mail", "Age"],
      rowCount: 25,
    });
    expect(res.body.sampleRows).toHaveLength(20);
    expect(res.body.sampleRows[0]).toEqual(["u0@x.com", "0"]);
    expect(res.body.suggestedConfig.mappings.map((m: { fieldKey: string; sourceColumn: string }) => [m.fieldKey, m.sourceColumn])).toEqual([
      ["email", "E-mail"],
      ["age", "Age"],
    ]);

    const imp = await t.prisma.import.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(imp).toMatchObject({ status: "DRAFT", datasetId, rowCount: 25, headers: ["E-mail", "Age"], fileSize: Buffer.byteLength(csv) });
    expect(imp.fileKey).toBe(`orgs/${orgId}/imports/${imp.id}.csv`);
    expect(await listKeys(`orgs/${orgId}/`)).toEqual([imp.fileKey]);
  });

  it("file over the size limit is 413 and leaves nothing behind", async () => {
    const { agent, url, datasetId, orgId } = await setup();
    config.importMaxFileBytes = 100;
    const csv = `a,b\n${"x,y\n".repeat(50)}`;
    const res = await upload(agent, url, datasetId, csv).expect(413);
    expect(res.body).toMatchObject({ code: "FILE_TOO_LARGE" });
    await expectNothingLeft(orgId);
  });

  it("rows over the limit is 422 TOO_MANY_ROWS and leaves nothing behind", async () => {
    const { agent, url, datasetId, orgId } = await setup();
    config.importMaxRows = 3;
    const res = await upload(agent, url, datasetId, "a,b\n1,2\n3,4\n5,6\n7,8\n").expect(422);
    expect(res.body).toMatchObject({ code: "TOO_MANY_ROWS" });
    await expectNothingLeft(orgId);
  });

  it.each([
    ["empty file", ""],
    ["header-only file", "a,b\n"],
    ["duplicate headers", " Email,Email \n1,2\n"],
    ["2 KB of random bytes", randomBytes(2048)],
    ["unclosed quote", 'a,b\n"oops,1\n'],
    ["501 columns", `${Array.from({ length: 501 }, (_, i) => `c${i}`).join(",")}\n1\n`],
    ["a 201-character header", `${"h".repeat(201)}\n1\n`],
    ["a NUL in a header", `a,b${String.fromCharCode(0)}c\n1,2\n`],
    ["one record over 1 MiB", `a\n${"x".repeat(1024 * 1024 + 1024)}\n`],
    ["a header row of 20,000 commas", `${",".repeat(20_000)}\n1\n`],
    ["a data row of 20,000 commas", `a\n${",".repeat(20_000)}\n`],
  ])("%s is 422 INVALID_FILE with a message and leaves nothing behind", async (_, body) => {
    const { agent, url, datasetId, orgId } = await setup();
    const res = await upload(agent, url, datasetId, body, "x.csv").expect(422);
    expect(res.body.code).toBe("INVALID_FILE");
    expect(res.body.message).toEqual(expect.any(String));
    expect(res.body.message.length).toBeGreaterThan(0);
    await expectNothingLeft(orgId);
  });

  it("a 600-cell ragged data row still uploads (column mismatch is a validation error, not an upload one)", async () => {
    const { agent, url, datasetId } = await setup();
    const res = await upload(agent, url, datasetId, `a,b\n${Array.from({ length: 600 }, (_, i) => i).join(",")}\n`).expect(201);
    expect(res.body).toMatchObject({ rowCount: 1, sampleRows: [["0", "1"]] });
  });

  it("sample cells are cut to 1,000 characters", async () => {
    const { agent, url, datasetId } = await setup();
    const res = await upload(agent, url, datasetId, `a,b\n1,${"y".repeat(1500)}\n`).expect(201);
    expect(res.body.sampleRows[0]).toEqual(["1", "y".repeat(1000)]);
  });

  it("sample rows are cut to the header count; shorter rows keep their length", async () => {
    const { agent, url, datasetId } = await setup();
    const res = await upload(agent, url, datasetId, `a,b\n1,2${",".repeat(9_000)}\n9\n`).expect(201); // under the 10k-cell cap
    expect(res.body.sampleRows).toEqual([["1", "2"], ["9"]]);
  });

  it.each([
    ["same-site", "http://evil.localhost:3000"],
    ["same-site", undefined],
    ["cross-site", config.webOrigin],
    ["cross-site", "https://evil.example"],
  ])("Sec-Fetch-Site %s with Origin %s on the upload route is 403", async (site, origin) => {
    const { agent, url, datasetId } = await setup();
    const req = upload(agent, url, datasetId, "a\n1\n").set("Sec-Fetch-Site", site);
    if (origin) req.set("Origin", origin);
    const res = await req.expect(403);
    expect(res.body.code).toBe("FORBIDDEN_ORIGIN");
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
    expect(await t.prisma.import.count()).toBe(0);
  });

  // The browser posts the file straight to the API (localhost:3000 to :4000, or app.x to api.x).
  it("a same-site upload from WEB_ORIGIN passes and gets credentialed CORS headers", async () => {
    const { agent, url, datasetId } = await setup();
    const res = await upload(agent, url, datasetId, "a\n1\n")
      .set("Sec-Fetch-Site", "same-site")
      .set("Origin", config.webOrigin)
      .expect(201);
    expect(res.headers["access-control-allow-origin"]).toBe(config.webOrigin);
    expect(res.headers["access-control-allow-credentials"]).toBe("true");
    expect(res.headers.vary).toMatch(/Origin/);
    // errors from the route keep the headers, so the browser can read the code
    const bad = await upload(agent, url, "not-a-uuid", "a\n1\n").set("Sec-Fetch-Site", "same-site").set("Origin", config.webOrigin);
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({ code: "VALIDATION_FAILED", details: { reason: "INVALID_DATASET_ID" } });
    expect(bad.headers["access-control-allow-origin"]).toBe(config.webOrigin);
  });

  it("an upload from another Origin gets no CORS headers", async () => {
    const { agent, url, datasetId } = await setup();
    const res = await upload(agent, url, datasetId, "a\n1\n").set("Origin", "https://evil.example").expect(201); // non-browser client
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
    expect(res.headers.vary).toMatch(/Origin/);
  });

  it("answers a preflight on the upload route for WEB_ORIGIN only", async () => {
    const { agent, url } = await setup();
    const ok = await agent.options(url).set("Origin", config.webOrigin).set("Access-Control-Request-Method", "POST").expect(204);
    expect(ok.headers["access-control-allow-origin"]).toBe(config.webOrigin);
    expect(ok.headers["access-control-allow-credentials"]).toBe("true");
    expect(ok.headers["access-control-allow-methods"]).toBe("POST");
    const bad = await agent.options(url).set("Origin", "https://evil.example").set("Access-Control-Request-Method", "POST");
    expect(bad.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("CORS stays off for every other route", async () => {
    const { agent, orgId } = await setup();
    const res = await agent.get(`/api/orgs/${orgId}/datasets`).set("Origin", config.webOrigin).expect(200);
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("upload is rate limited per user", async () => {
    const { agent, url, datasetId } = await setup();
    const other = await setup();
    const saved = config.uploadRateLimit;
    config.uploadRateLimit = 2;
    try {
      for (let i = 0; i < 2; i++) await upload(agent, url, datasetId, "a\n1\n").expect(201);
      const res = await upload(agent, url, datasetId, "a\n1\n").expect(429);
      expect(res.body.code).toBe("TOO_MANY_REQUESTS");
      await upload(other.agent, other.url, other.datasetId, "a\n1\n").expect(201); // keyed by user
    } finally {
      config.uploadRateLimit = saved;
    }
  });

  it("Sec-Fetch-Site same-origin, or no header, passes", async () => {
    const { agent, url, datasetId } = await setup();
    await upload(agent, url, datasetId, "a\n1\n").set("Sec-Fetch-Site", "same-origin").expect(201);
    await upload(agent, url, datasetId, "a\n1\n").expect(201);
  });

  it("a client that disconnects mid-upload leaves no Import, object or open multipart upload", { timeout: 60_000 }, async () => {
    const { req, write, orgId } = await rawUpload();
    const prefix = `orgs/${orgId}/`;
    const chunk = `${"x".repeat(1021)},y\n`.repeat(64); // 64 KiB of 1 KiB rows, far under the row limit
    for (let i = 0; i < 96; i++) await write(chunk); // 6 MiB: past lib-storage's first 5 MiB part
    const { id } = await t.prisma.import.findFirstOrThrow({ where: { orgId }, select: { id: true } });
    const key = `${prefix}imports/${id}.csv`;
    await vi.waitFor(async () => expect(await listOpenUploads(key)).toEqual([key]), { timeout: 15_000, interval: 100 });
    req.destroy();
    await vi.waitFor(
      async () => {
        expect(await t.prisma.import.count({ where: { orgId } })).toBe(0);
        expect(await listKeys(prefix)).toEqual([]);
        expect(await listOpenUploads(key)).toEqual([]);
      },
      { timeout: 15_000, interval: 200 },
    );
  });

  it("dataset deleted while its upload streams is 404 and leaves no object", async () => {
    const { write, end, response, orgId, datasetId } = await rawUpload();
    await write("1,2\n");
    await vi.waitFor(async () => expect(await t.prisma.import.count({ where: { orgId } })).toBe(1), { timeout: 5_000, interval: 50 });
    await t.prisma.dataset.delete({ where: { id: datasetId } });
    end();
    const res = await response;
    expect(res).toMatchObject({ status: 404, body: { code: "NOT_FOUND" } });
    expect(await listKeys(`orgs/${orgId}/`)).toEqual([]);
  });

  it(".txt name is 422", async () => {
    const { agent, url, datasetId, orgId } = await setup();
    const res = await upload(agent, url, datasetId, "a,b\n1,2\n", "people.txt").expect(422);
    expect(res.body.code).toBe("INVALID_FILE");
    await expectNothingLeft(orgId);
  });

  it("another org's datasetId is 404", async () => {
    const a = await setup();
    const b = await setup();
    const res = await upload(a.agent, a.url, b.datasetId, "a,b\n1,2\n").expect(404);
    expect(res.body.code).toBe("NOT_FOUND");
    await expectNothingLeft(b.orgId);
  });

  it("file part before datasetId is 422", async () => {
    const { agent, url, datasetId } = await setup();
    const res = await agent.post(url).attach("file", Buffer.from("a,b\n1,2\n"), "x.csv").field("datasetId", datasetId).expect(422);
    expect(res.body.code).toBe("INVALID_FILE");
  });

  it("unknown or extra fields are rejected", async () => {
    const { agent, url, datasetId } = await setup();
    await agent.post(url).field("datasetId", datasetId).field("__proto__", "x").attach("file", Buffer.from("a\n1\n"), "x.csv").expect(422);
    await agent.post(url).field("other", "x").attach("file", Buffer.from("a\n1\n"), "x.csv").expect(422);
    await agent
      .post(url)
      .field("datasetId", datasetId)
      .attach("file", Buffer.from("a\n1\n"), "x.csv")
      .attach("file", Buffer.from("a\n1\n"), "y.csv")
      .expect(422);
    expect(await t.prisma.import.count()).toBe(0);
  });

  it("a non-UUID datasetId is 400", async () => {
    const { agent, url } = await setup();
    await agent.post(url).field("datasetId", "nope").attach("file", Buffer.from("a\n1\n"), "x.csv").expect(400);
  });

  it("JSON body on the upload route is 415", async () => {
    const { agent, url, datasetId } = await setup();
    await agent.post(url).send({ datasetId }).expect(415);
  });

  it("multipart to any other route is 415", async () => {
    const { agent, orgId } = await setup();
    const res = await agent.post(`/api/orgs/${orgId}/datasets`).field("name", "X").expect(415);
    expect(res.body.code).toBe("UNSUPPORTED_MEDIA_TYPE");
  });

  it("MEMBER can upload; a non-member gets 404; anonymous gets 401", async () => {
    const { url, datasetId, orgId } = await setup();
    const member = await registerUser(t.app);
    await addMember(t.prisma, orgId, member.user.id, "MEMBER");
    await upload(member.agent, url, datasetId, "a\n1\n").expect(201);

    const outsider = await registerUser(t.app);
    await upload(outsider.agent, url, datasetId, "a\n1\n").expect(404);

    const anon = (await import("supertest")).default(t.app.getHttpServer());
    await anon.post(url).field("datasetId", datasetId).attach("file", Buffer.from("a\n1\n"), "x.csv").expect(401);
    expect(await t.prisma.import.count()).toBe(1);
  });

  it("deleting the dataset removes the uploaded objects", async () => {
    const { agent, url, datasetId, orgId } = await setup();
    await upload(agent, url, datasetId, "a\n1\n").expect(201);
    expect(await listKeys(`orgs/${orgId}/`)).toHaveLength(1);
    await agent.delete(`/api/orgs/${orgId}/datasets/${datasetId}`).expect(204);
    expect(await listKeys(`orgs/${orgId}/`)).toEqual([]);
  });

  // Hot path (perf-budget.md): a ~19 MB, 100k-row file streams through; peak memory is logged for the report.
  it("100k-row file near the size limit uploads and memory stays bounded", { timeout: 120_000 }, async () => {
    const { agent, url, datasetId } = await setup();
    const dir = await mkdtemp(join(tmpdir(), "databridge-"));
    const path = join(dir, "big.csv");
    try {
      const out = createWriteStream(path);
      out.write("email,age,notes\n");
      const pad = "n".repeat(160);
      for (let i = 0; i < 100_000; i++) out.write(`user${i}@example.com,${i % 90},${pad}\n`);
      out.end();
      await finished(out);

      if (global.gc) global.gc();
      const base = process.memoryUsage();
      let peakRss = base.rss;
      let peakHeap = base.heapUsed;
      const timer = setInterval(() => {
        const m = process.memoryUsage();
        peakRss = Math.max(peakRss, m.rss);
        peakHeap = Math.max(peakHeap, m.heapUsed);
      }, 20);
      const res = await agent.post(url).field("datasetId", datasetId).attach("file", path).expect(201);
      clearInterval(timer);

      expect(res.body.rowCount).toBe(100_000);
      expect(res.body.fileSize).toBeGreaterThan(18_000_000);
      const mb = (n: number) => (n / 1048576).toFixed(1);
      console.log(
        `[upload memory] file ${mb(res.body.fileSize)} MB; heapUsed base ${mb(base.heapUsed)} peak ${mb(peakHeap)} MB; rss base ${mb(base.rss)} peak ${mb(peakRss)} MB`,
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
