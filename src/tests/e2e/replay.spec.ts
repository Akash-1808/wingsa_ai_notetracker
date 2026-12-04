import { expect, test } from "@playwright/test";
import { expectNoInputs, openAsStranger, stopAndGetLink, waitForFinalLines } from "./helpers";

// "Try it with a sample recording": the sample file goes through the same capture, STT and notes path as the mic.
test("replay the sample, stop, open the notes", async ({ page, browser }) => {
  await page.goto("/?mockFast=1");
  await page.getByTestId("replay").click();
  await expect(page).toHaveURL(/sources=replay/);
  await expect(page.getByText("Playing the sample recording")).toBeVisible();

  await waitForFinalLines(page, 4);
  const url = await stopAndGetLink(page);

  const stranger = await openAsStranger(browser, url);
  await expect(stranger.page.getByRole("heading", { name: "Full transcript" })).toBeVisible();
  expect(await stranger.page.locator("section[aria-labelledby=transcript] li").count()).toBeGreaterThanOrEqual(4);
  await expectNoInputs(stranger.page);
  await stranger.close();
});
