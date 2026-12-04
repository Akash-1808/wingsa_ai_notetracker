import { expect, test } from "@playwright/test";
import { openAsStranger, waitForFinalLines } from "./helpers";

// A refresh in the middle of a recording must not lose the transcript.
test("reload mid-recording, resume, get notes from the saved transcript", async ({ page, browser }) => {
  page.on("dialog", (d) => void d.accept()); // the "leave this page?" prompt shown while recording

  await page.goto("/record?sources=mic&mockFast=1");
  await waitForFinalLines(page, 3);
  await page.waitForTimeout(800); // let the last lines reach IndexedDB

  await page.reload();
  const dialog = page.getByTestId("resume-dialog");
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId("stop")).toHaveCount(0); // resuming must not start a new recording

  await dialog.getByRole("button", { name: "Generate notes from saved transcript" }).click();
  await expect(page.getByTestId("notes-link-card")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("stop")).toHaveCount(0);
  const url = (await page.getByTestId("notes-url").textContent())!.trim();

  const stranger = await openAsStranger(browser, url);
  expect(await stranger.page.locator("section[aria-labelledby=transcript] li").count()).toBeGreaterThanOrEqual(3);
  await stranger.close();

  // Nothing left to resume afterwards.
  await page.goto("/record?sources=replay&mockFast=1");
  await expect(page.getByTestId("resume-dialog")).toHaveCount(0);
});
