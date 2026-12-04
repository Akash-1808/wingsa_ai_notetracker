import { expect, test } from "@playwright/test";
import { stopAndGetLink, waitForFinalLines } from "./helpers";

test("live AI highlights appear in the transcript, survive Stop and keep manual markers", async ({ page }) => {
  test.setTimeout(100_000);
  let requests = 0;
  await page.route("**/api/highlights", async (route) => {
    requests++;
    const { transcript } = route.request().postDataJSON();
    expect(transcript.length).toBeGreaterThanOrEqual(3);
    expect(transcript.length).toBeLessThanOrEqual(100);
    await route.fulfill({ json: {
      enabled: true,
      highlights: [{ id: "ai-browser-test", timestampMs: transcript[1].startMs, label: "Important meeting decision" }],
    } });
  });
  await page.goto("/?mockFast=1");
  await page.getByTestId("record").click();
  await waitForFinalLines(page, 3);
  await page.getByTestId("highlight").click();
  const sidebar = page.getByRole("complementary", { name: "Meeting information" });
  await expect(sidebar).toContainText("Important meeting decision", { timeout: 70_000 });
  expect(requests).toBe(1);
  await expect(page.getByTestId("highlight")).toContainText("(1)");
  expect(await page.locator('[data-testid="transcript-line"][class*="bg-[#f0f5dd]"]').count()).toBeGreaterThan(0);
  const url = await stopAndGetLink(page);
  await page.goto(url);
  const highlights = page.locator('section[aria-labelledby="highlights"]');
  await expect(highlights).toContainText("Important meeting decision");
  expect(await highlights.locator("a").count()).toBe(2);
  expect(requests).toBe(1);
});
