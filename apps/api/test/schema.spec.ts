import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

// Raw SQL on purpose: these constraints are the database's last line of defence,
// so they are checked without Prisma in between.
const db = new Client({ connectionString: process.env.TEST_DATABASE_URL });
const id = () => randomUUID();

async function seedDataset() {
  const orgId = id();
  const userId = id();
  const datasetId = id();
  const fieldId = id();
  await db.query(`INSERT INTO "Organization" (id, name) VALUES ($1, 'Acme')`, [orgId]);
  await db.query(
    `INSERT INTO "User" (id, email, name, "passwordHash") VALUES ($1, $2, 'Ann', 'x')`,
    [userId, `${userId}@example.com`],
  );
  await db.query(
    `INSERT INTO "Dataset" (id, "orgId", name, "updatedAt") VALUES ($1, $2, 'People', now())`,
    [datasetId, orgId],
  );
  await db.query(
    `INSERT INTO "DatasetField" (id, "datasetId", key, label, type, "unique", position)
     VALUES ($1, $2, 'email', 'Email', 'EMAIL', true, 0)`,
    [fieldId, datasetId],
  );
  return { orgId, userId, datasetId, fieldId };
}

const insertInvitation = (orgId: string, userId: string, status: string, email = "bob@example.com") =>
  db.query(
    `INSERT INTO "Invitation" (id, "orgId", email, role, "tokenHash", status, "invitedById", "expiresAt")
     VALUES ($1, $2, $3, 'MEMBER', $4, $5, $6, now() + interval '7 days')`,
    [id(), orgId, email, id(), status, userId],
  );

const insertRecord = (orgId: string, datasetId: string, importId: string, rowNumber: number) =>
  db.query(
    `INSERT INTO "Record" (id, "orgId", "datasetId", "importId", "rowNumber", data)
     VALUES ($1, $2, $3, $4, $5, '{}') RETURNING id`,
    [id(), orgId, datasetId, importId, rowNumber],
  );

describe("schema constraints", () => {
  beforeAll(() => db.connect());
  afterAll(() => db.end());
  // Every test runs in a transaction that is rolled back, so nothing leaks between tests.
  beforeEach(() => db.query("BEGIN"));
  afterEach(() => db.query("ROLLBACK"));

  it("allows only one PENDING invitation per (orgId, email)", async () => {
    const { orgId, userId } = await seedDataset();
    await insertInvitation(orgId, userId, "PENDING");
    await expect(insertInvitation(orgId, userId, "PENDING")).rejects.toMatchObject({
      code: "23505",
      constraint: "Invitation_orgId_email_pending_key",
    });
  });

  it("allows a REVOKED invitation next to a PENDING one for the same (orgId, email)", async () => {
    const { orgId, userId } = await seedDataset();
    await insertInvitation(orgId, userId, "PENDING");
    await expect(insertInvitation(orgId, userId, "REVOKED")).resolves.toBeDefined();
  });

  it("rejects a second Record with the same (importId, rowNumber)", async () => {
    const { orgId, datasetId } = await seedDataset();
    const importId = id();
    await insertRecord(orgId, datasetId, importId, 2);
    await expect(insertRecord(orgId, datasetId, importId, 2)).rejects.toMatchObject({
      code: "23505",
      constraint: "Record_importId_rowNumber_key",
    });
  });

  it("rejects a second RecordUniqueValue with the same (datasetId, fieldId, value)", async () => {
    const { orgId, datasetId, fieldId } = await seedDataset();
    const importId = id();
    const first = await insertRecord(orgId, datasetId, importId, 2);
    const second = await insertRecord(orgId, datasetId, importId, 3);
    const insertValue = (recordId: string) =>
      db.query(
        `INSERT INTO "RecordUniqueValue" ("datasetId", "fieldId", value, "recordId")
         VALUES ($1, $2, 'bob@example.com', $3)`,
        [datasetId, fieldId, recordId],
      );
    await insertValue(first.rows[0].id);
    await expect(insertValue(second.rows[0].id)).rejects.toMatchObject({
      code: "23505",
      constraint: "RecordUniqueValue_pkey",
    });
  });

  it("rejects a Record whose orgId is not its dataset's org", async () => {
    const { datasetId } = await seedDataset();
    const other = await seedDataset();
    await expect(insertRecord(other.orgId, datasetId, id(), 2)).rejects.toMatchObject({
      code: "23503",
      constraint: "Record_orgId_datasetId_fkey",
    });
  });

  it("rejects a User email that is not lowercase", async () => {
    await expect(
      db.query(`INSERT INTO "User" (id, email, name, "passwordHash") VALUES ($1, 'Ann@Example.com', 'Ann', 'x')`, [id()]),
    ).rejects.toMatchObject({ code: "23514", constraint: "User_email_lowercase_check" });
  });

  it("rejects an Invitation email that is not lowercase", async () => {
    const { orgId, userId } = await seedDataset();
    await expect(insertInvitation(orgId, userId, "PENDING", "Bob@Example.com")).rejects.toMatchObject({
      code: "23514",
      constraint: "Invitation_email_lowercase_check",
    });
  });

  it("rejects a negative Dataset recordCount", async () => {
    const { datasetId } = await seedDataset();
    await expect(db.query(`UPDATE "Dataset" SET "recordCount" = -1 WHERE id = $1`, [datasetId])).rejects.toMatchObject({
      code: "23514",
      constraint: "Dataset_recordCount_nonnegative_check",
    });
  });
});
