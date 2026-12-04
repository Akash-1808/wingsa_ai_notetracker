import { expect, test } from "@playwright/test";
import { expectNoInputs, finalRows, openAsStranger, rowsSettledInPlace, stopAndGetLink, waitForFinalLines, watchInterimRows } from "./helpers";

// The whole product in one run, with the mock recognizer at 10x speed (`?mockFast=1`).
test("record, rename, highlight, stop, and a stranger opens the notes", async ({ page, browser }) => {
  await watchInterimRows(page);
  // No uncaught errors and no React (hydration) errors on any page of the flow.
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(String(e)));
  page.on("console", (m) => m.type() === "error" && /react|hydrat/i.test(m.text()) && problems.push(m.text()));

  await page.goto("/?mockFast=1");
  await page.getByTestId("record").click(); // Microphone is the default choice
  await expect(page).toHaveURL(/\/record\?sources=mic/);
  await expect(page.getByTestId("connection")).toHaveAttribute("data-connection", "live");

  // Lines arrive; every row has a speaker and a timestamp; two speakers are told apart.
  await waitForFinalLines(page, 14);
  expect(await rowsSettledInPlace(page)).not.toHaveLength(0); // grey first, then the same row turns final
  for (const row of await finalRows(page).all()) {
    await expect(row.getByTestId("speaker-chip")).not.toHaveText("");
    await expect(row).toContainText(/\[\d\d:\d\d\]/);
  }
  const names = new Set(await page.getByTestId("speaker-chip").allTextContents());
  expect(names.size).toBe(2);

  // Rename: every row of that speaker changes.
  const chips = page.getByTestId("speaker-chip");
  const before = (await chips.first().textContent())!.trim();
  await chips.first().click();
  await page.getByRole("textbox", { name: `Rename ${before}` }).fill("Asha");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("speaker-chip").filter({ hasText: before })).toHaveCount(0);
  expect(await page.getByTestId("speaker-chip").filter({ hasText: "Asha" }).count()).toBeGreaterThan(1);

  await page.getByTestId("highlight").click();
  await expect(page.getByTestId("highlight")).toContainText("(1)");

  const url = await stopAndGetLink(page);
  await expect(page.getByTestId("stop-to-notes")).toHaveText(/\d+\.\d s/);

  // A stranger (new context) sees finished notes.
  const stranger = await openAsStranger(browser, url);
  const notes = stranger.page;
  await expect(notes.getByRole("heading", { name: "Summary" })).toBeVisible();
  await expect(notes.getByRole("heading", { name: "Decisions" })).toBeVisible();
  await expect(notes.getByRole("heading", { name: "Action items" })).toBeVisible();
  await expect(notes.getByRole("heading", { name: "Highlights" })).toBeVisible();
  expect(await notes.locator("#decisions ~ ul li, section[aria-labelledby=decisions] li").count()).toBeGreaterThanOrEqual(1);
  expect(await notes.locator("section[aria-labelledby=actions] tbody tr").count()).toBeGreaterThanOrEqual(1);
  await expect(notes.locator("#transcript ~ ol")).toContainText("Asha");

  // Every time link points at a transcript line that exists, and following one lands on it.
  const links = notes.locator('a[href^="#line-"]');
  expect(await links.count()).toBeGreaterThan(1);
  for (const href of await links.evaluateAll((as) => as.map((a) => a.getAttribute("href")!))) {
    expect(await notes.locator(`[id="${href.slice(1)}"]`).count()).toBe(1);
  }
  const first = links.first();
  const target = (await first.getAttribute("href"))!.slice(1);
  await first.click();
  await expect(notes.locator(":target")).toHaveAttribute("id", target);

  await expectNoInputs(notes);
  await stranger.close();

  expect(problems).toEqual([]);
});
