import { expect, test } from "@playwright/test";
import { register } from "./helpers";

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

test("an invited user registers with the locked email and lands in the org", async ({ page, browser }) => {
  const stamp = Date.now();
  const owner = await register(page, `owner-${stamp}@example.com`, "Olive Owner");

  await page.goto(`/orgs/${owner}/members`);
  await page.getByRole("button", { name: "Invite member" }).first().click();
  const invited = `invitee-${stamp}@example.com`;
  await page.getByRole("textbox", { name: "Email" }).fill(invited);
  await page.getByRole("combobox", { name: "Role" }).click();
  await page.getByRole("option", { name: "Admin", exact: true }).click();
  await page.getByRole("button", { name: "Create link" }).click();
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Invitation link copied" })).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toBe(await page.getByRole("textbox", { name: "Invitation link" }).inputValue());

  // A second browser context has no cookies: a different person.
  const guest = await browser.newContext();
  const guestPage = await guest.newPage();
  await guestPage.goto(link);
  await guestPage.getByRole("link", { name: "Create account" }).click();
  await expect(guestPage.getByLabel("Email")).toHaveValue(invited);
  await expect(guestPage.getByLabel("Email")).not.toBeEditable();
  await guestPage.getByLabel("Name").fill("Ida Invitee");
  await guestPage.getByLabel("Password").fill("e2e-password-1");
  await guestPage.getByRole("button", { name: "Create account" }).click();

  await guestPage.getByRole("button", { name: "Accept invitation" }).click();
  await guestPage.waitForURL(new RegExp(`/orgs/${owner}/`));
  await guestPage.goto(`/orgs/${owner}/members`);
  await expect(guestPage.getByRole("heading", { name: "Members", exact: true })).toBeVisible();
  await expect(guestPage.getByRole("row", { name: /Ida Invitee.*Admin/ })).toBeVisible();
  await guest.close();
});
