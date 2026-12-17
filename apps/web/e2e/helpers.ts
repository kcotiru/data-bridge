import { expect, type Page } from "@playwright/test";

export const password = "e2e-password-1";

/** Registers a fresh user (unique email) and waits for their own dashboard; returns the org id. */
export async function register(page: Page, email: string, name = "E2E User") {
  await page.goto("/register");
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL(/\/orgs\/[^/]+\/dashboard$/);
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  return page.url().match(/\/orgs\/([^/]+)\//)![1];
}
