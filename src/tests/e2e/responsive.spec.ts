import { expect, test } from "@playwright/test";

test("landing and recording workspace fit a narrow viewport", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/?mockFast=1");
  await expect(page.getByRole("heading", { name: "Your meetings deserve a better memory." })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByTestId("replay").click();
  await expect(page.getByRole("heading", { name: "Live transcript" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
