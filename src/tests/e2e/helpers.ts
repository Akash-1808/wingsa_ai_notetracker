import { expect, type Browser, type Page } from "@playwright/test";

/** Records, inside the page, which transcript rows were ever grey (interim) and which became final (same row id). */
export async function watchInterimRows(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __rows: { interim: string[]; final: string[] } };
    w.__rows = { interim: [], final: [] };
    const scan = () => {
      for (const li of document.querySelectorAll<HTMLElement>('[data-testid="transcript-line"]')) {
        const bucket = li.dataset.final === "true" ? w.__rows.final : w.__rows.interim;
        if (!bucket.includes(li.id)) bucket.push(li.id);
      }
    };
    new MutationObserver(scan).observe(document, { subtree: true, childList: true, attributes: true });
  });
}

/** Row ids that were seen grey first and later black: proof that an interim is replaced in place. */
export async function rowsSettledInPlace(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const r = (window as unknown as { __rows: { interim: string[]; final: string[] } }).__rows;
    return r.interim.filter((id) => r.final.includes(id));
  });
}

export const finalRows = (page: Page) => page.locator('[data-testid="transcript-line"][data-final="true"]');

export async function waitForFinalLines(page: Page, count: number): Promise<void> {
  await expect.poll(async () => finalRows(page).count(), { timeout: 60_000 }).toBeGreaterThanOrEqual(count);
}

/** Presses Stop and returns the notes link once the card appears. */
export async function stopAndGetLink(page: Page): Promise<string> {
  await page.getByTestId("stop").click();
  const card = page.getByTestId("notes-link-card");
  await expect(card).toBeVisible({ timeout: 30_000 });
  const url = (await page.getByTestId("notes-url").textContent())?.trim() ?? "";
  expect(url).toMatch(/\/n\/[A-Za-z0-9_-]{21}$/);
  return url;
}

/** Opens the link as a stranger would: a fresh browser context, no cookies, no storage, no permissions. */
export async function openAsStranger(browser: Browser, url: string): Promise<{ page: Page; close: () => Promise<void> }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const res = await page.goto(url);
  expect(res?.status()).toBe(200);
  return { page, close: () => context.close() };
}

/** The notes page is read-only: nothing on it takes input. */
export async function expectNoInputs(page: Page): Promise<void> {
  expect(await page.locator("form, input, textarea, select, [contenteditable]").count()).toBe(0);
}
