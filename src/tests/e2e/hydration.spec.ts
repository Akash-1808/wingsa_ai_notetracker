import { expect, test } from "@playwright/test";

for (const supported of [true, false]) {
  test(`browser support hydrates consistently when ${supported ? "supported" : "unsupported"}`, async ({ browser }) => {
    const context = await browser.newContext();
    if (!supported) {
      await context.addInitScript(() => {
        Object.defineProperty(navigator, "userAgentData", { value: undefined });
        Object.defineProperty(navigator, "userAgent", { value: "Unsupported browser" });
      });
    }
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });

    await page.goto("/");
    if (supported) {
      await expect(page.getByTestId("record")).toBeEnabled();
      await expect(page.getByTestId("unsupported")).toHaveCount(0);
    } else {
      await expect(page.getByTestId("record")).toBeDisabled();
      await expect(page.getByTestId("unsupported")).toBeVisible();
    }
    await page.goto("/record?sources=tab");
    if (supported) {
      await expect(page.getByTestId("start")).toBeVisible();
      await expect(page.getByTestId("unsupported")).toHaveCount(0);
    } else {
      await expect(page.getByTestId("unsupported")).toBeVisible();
      await expect(page.getByTestId("start")).toHaveCount(0);
    }
    expect(errors.filter((error) => /hydrat|react\.dev\/errors\/(418|423|425)/i.test(error))).toEqual([]);
    await context.close();
  });
}

test("UI icons use the locally loaded Phosphor font", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => document.fonts.ready);
  expect(await page.locator("main svg, header svg, footer svg").count()).toBe(0);
  const icon = page.locator(".brand-mark .ph").first();
  await expect(icon).toHaveCSS("font-family", /Phosphor/);
  expect(await icon.evaluate((element) => getComputedStyle(element, "::before").content)).not.toBe("none");
  expect(await page.evaluate(() => document.fonts.check('16px "Phosphor"'))).toBe(true);
});
