// Writes samples/customers-100k.csv (gitignored): 100,000 valid Customers rows with unique emails.
// Usage: node samples/generate-large.mjs [rows]
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const rows = Number(process.argv[2] ?? 100_000);
const lines = ["Email,Name,Signup Date,Newsletter,Orders,Referrals"];
for (let i = 1; i <= rows; i++) {
  const day = String((i % 28) + 1).padStart(2, "0");
  const month = String((i % 12) + 1).padStart(2, "0");
  lines.push(`customer${i}@example.com,Customer ${i},2024-${month}-${day},${i % 2 ? "yes" : "no"},${i % 50},${i % 7 ? "" : i % 5}`);
}
const out = fileURLToPath(new URL("customers-100k.csv", import.meta.url));
writeFileSync(out, lines.join("\n") + "\n");
console.log(`Wrote ${rows} rows to ${out}`);
