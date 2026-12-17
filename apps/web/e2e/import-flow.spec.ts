import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { password, register } from "./helpers";

test("registers, logs in, imports the messy file and downloads the failed rows", async ({ page }) => {
  const email = `import-${Date.now()}@example.com`;
  const orgId = await register(page, email);

  // Log out and back in: a fresh session must reach the same organization.
  await page.getByRole("button", { name: /account menu$/ }).click();
  await page.getByRole("menuitem", { name: "Log out" }).click();
  await page.waitForURL("**/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await page.waitForURL(`**/orgs/${orgId}/dashboard`);

  // A dataset whose labels match the file's headers, so the suggested mapping fits.
  await page.goto(`/orgs/${orgId}/datasets/new`);
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Customers");
  const fields = [
    { label: "Email", type: "Email", flags: ["Required", "Unique"] },
    { label: "Name", type: "Text", flags: [] },
    { label: "Signup Date", type: "Date", flags: [] },
    { label: "Newsletter", type: "True/false", flags: [] },
    { label: "Orders", type: "Number", flags: [] },
  ];
  for (const [i, f] of fields.entries()) {
    if (i > 0) await page.getByRole("button", { name: "Add field" }).click();
    const row = page.getByRole("group", { name: `Field ${i + 1}`, exact: true });
    await row.getByRole("textbox", { name: "Label" }).fill(f.label);
    if (f.type !== "Text") {
      await row.getByRole("combobox", { name: "Type" }).click();
      await page.getByRole("option", { name: f.type, exact: true }).click();
    }
    for (const flag of f.flags) await row.getByRole("checkbox", { name: flag }).check();
  }
  await page.getByRole("button", { name: "Create dataset" }).click();
  await page.waitForURL(/\/datasets\/(?!new$)[^/]+$/);
  const datasetId = page.url().split("/").pop()!;

  // Steps 1 to 3: dataset (preselected by the URL), upload (moves on to the preview by itself), preview.
  await page.goto(`/orgs/${orgId}/imports/new?datasetId=${datasetId}`);
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByLabel("Choose a CSV file").setInputFiles("e2e/fixtures/customers-messy.csv");
  await page.getByRole("button", { name: "Next" }).click();

  // Step 4: the suggested mapping stands; pick the date format explicitly.
  await page.getByRole("button", { name: "Edit transforms for Signup Date" }).click();
  const dialog = page.getByRole("dialog", { name: "Transforms for Signup Date" });
  await dialog.getByRole("combobox", { name: "Date format in the file" }).click();
  await page.getByRole("option", { name: "YYYY-MM-DD (2024-01-31)" }).click();
  await dialog.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByText("Trim spaces, Parse date (YYYY-MM-DD)")).toBeVisible();

  // Steps 5 and 6: validate, check the counts, confirm.
  await page.getByRole("button", { name: "Validate rows" }).click();
  await page.getByRole("button", { name: "Review results" }).click();
  const count = (label: string) => page.getByText(label, { exact: true }).locator("xpath=following-sibling::dd");
  await expect(count("Rows in file")).toHaveText("10");
  await expect(count("With errors")).toHaveText("6");
  await page.getByRole("button", { name: "Start import" }).click();

  // Detail page: the 6 invalid rows (five bad values and the in-file duplicate email) are the failed rows.
  await page.waitForURL(new RegExp(`/orgs/${orgId}/imports/[0-9a-f-]{36}$`));
  await expect(page.getByText("Completed with errors").first()).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: "Download failed rows" }).click(),
  ]);
  const lines = (await readFile((await download.path())!, "utf8")).trim().split("\n");
  expect(lines[0]).toContain("_row_number");
  expect(lines).toHaveLength(1 + 6);
});
