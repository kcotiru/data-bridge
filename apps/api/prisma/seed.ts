// Demo data (spec section 14). Idempotent: every row is found by a natural key and only created when
// missing, so a second run changes nothing (no re-hash, no field rewrites on a dataset that has records).
// Creates no records, so each dataset's cached recordCount stays at its default 0.
// Run: pnpm --filter @databridge/api db:seed (DATABASE_URL from the environment or the root .env).
import { PrismaPg } from "@prisma/adapter-pg";
import * as argon2 from "argon2";
import { type FieldType, Prisma, PrismaClient } from "../src/generated/prisma/client";
import { defaultTransforms } from "../src/pipeline/transforms";

const DEMO_EMAIL = "demo@databridge.local";
const DEMO_PASSWORD = "databridge-demo"; // local demo only, printed in the README

type Field = { key: string; label: string; type: FieldType; required?: boolean; unique?: boolean };
const customers: Field[] = [
  { key: "email", label: "Email", type: "EMAIL", required: true, unique: true },
  { key: "name", label: "Name", type: "STRING", required: true },
  { key: "signup_date", label: "Signup Date", type: "DATE" },
  { key: "newsletter", label: "Newsletter", type: "BOOLEAN" },
  { key: "orders", label: "Orders", type: "NUMBER" },
  { key: "referrals", label: "Referrals", type: "NUMBER" },
];
const products: Field[] = [
  { key: "sku", label: "SKU", type: "STRING", required: true, unique: true },
  { key: "name", label: "Name", type: "STRING", required: true },
  { key: "price", label: "Price", type: "NUMBER", required: true },
  { key: "active", label: "Active", type: "BOOLEAN" },
  { key: "launched", label: "Launched", type: "DATE" },
];

// The demo OWNER's password is public, so never seed a remote database by accident.
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "postgres"]);
const dbHost = (() => {
  try {
    return new URL(process.env.DATABASE_URL ?? "").hostname;
  } catch {
    return "";
  }
})();
if (!LOCAL_HOSTS.has(dbHost) && process.env.ALLOW_DEMO_SEED !== "1") {
  console.error(
    `Refusing to seed: DATABASE_URL host "${dbHost}" is not localhost, 127.0.0.1 or postgres. ` +
      `The demo account's password is public. Set ALLOW_DEMO_SEED=1 to seed anyway.`,
  );
  process.exit(1);
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });

async function main() {
  const user = await prisma.user.upsert({
    where: { email: DEMO_EMAIL },
    create: { email: DEMO_EMAIL, name: "Demo User", passwordHash: await argon2.hash(DEMO_PASSWORD) },
    update: {},
    select: { id: true },
  });

  // Organization has no natural unique key: the demo user's "Acme Corp" is the key.
  const orgName = "Acme Corp";
  // One transaction, so a failed membership upsert cannot leave an orphan org that the next run would not find.
  const org = await prisma.$transaction(async (tx) => {
    const org =
      (await tx.organization.findFirst({ where: { name: orgName, memberships: { some: { userId: user.id } } }, select: { id: true } })) ??
      (await tx.organization.create({ data: { name: orgName }, select: { id: true } }));
    await tx.membership.upsert({
      where: { userId_orgId: { userId: user.id, orgId: org.id } },
      create: { userId: user.id, orgId: org.id, role: "OWNER" },
      update: {},
    });
    return org;
  });
  await prisma.user.update({ where: { id: user.id }, data: { lastOrgId: org.id } });

  const dataset = (name: string, description: string, fields: Field[]) =>
    prisma.dataset.upsert({
      where: { orgId_name: { orgId: org.id, name } },
      create: { orgId: org.id, name, description, fields: { create: fields.map((f, position) => ({ ...f, position })) } },
      update: {},
      select: { id: true },
    });
  const customersDs = await dataset("Customers", "Customer list, unique by email", customers);
  await dataset("Products", "Product catalog, unique by SKU", products);

  // Maps each field from the CSV column named like its label, with the wizard's default transforms.
  const config = { mappings: customers.map((f) => ({ fieldKey: f.key, sourceColumn: f.label, transforms: defaultTransforms(f.type) })) };
  const templateName = "Customers CSV";
  await prisma.mappingTemplate.upsert({
    where: { datasetId_name: { datasetId: customersDs.id, name: templateName } },
    create: { orgId: org.id, datasetId: customersDs.id, name: templateName, config: config as Prisma.InputJsonValue, createdById: user.id },
    update: {},
  });

  console.log(`Seeded ${DEMO_EMAIL} in "${orgName}" (${org.id}): datasets Customers, Products; template "${templateName}"`);
}

main()
  .catch((e: unknown) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
