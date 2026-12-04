import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { expectNoInputs } from "./helpers";

const dir = resolve(process.cwd(), ".data-e2e", "meetings");

function line(i: number) {
  return {
    id: `n${String(i).padStart(9, "0")}`,
    source: "mic",
    speakerKey: i % 2 ? "spk:1" : "spk:0",
    speaker: i % 2 ? "Ben" : "Asha",
    startMs: i * 4000,
    endMs: i * 4000 + 3000,
    text: `Line number ${i}.`,
    isFinal: true,
  };
}

function record(id: string, over: Record<string, unknown>) {
  return {
    id,
    createdAt: "2026-12-04T10:00:00.000Z",
    title: "Seeded meeting",
    durationMs: 20000,
    transcript: [line(0), line(1), line(2)],
    speakers: { "spk:0": "Asha", "spk:1": "Ben" },
    highlights: [],
    status: "transcript_only",
    notes: null,
    notesError: "We couldn't generate notes for this meeting. The full transcript is below.",
    timings: {},
    ...over,
  };
}

const TRANSCRIPT_ONLY = "TranscriptOnlyE2eAaa1";
const PENDING = "PendingE2eAaaaaaaaaa1";
if (TRANSCRIPT_ONLY.length !== 21 || PENDING.length !== 21) throw new Error("test ids must be 21 characters");

test.beforeAll(() => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, `${TRANSCRIPT_ONLY}.json`), JSON.stringify(record(TRANSCRIPT_ONLY, {})));
  writeFileSync(resolve(dir, `${PENDING}.json`), JSON.stringify(record(PENDING, { status: "pending", notesError: null })));
});

test.afterAll(() => {
  rmSync(resolve(dir, `${TRANSCRIPT_ONLY}.json`), { force: true });
  rmSync(resolve(dir, `${PENDING}.json`), { force: true });
});

test("an unknown or malformed id is a 404", async ({ page }) => {
  for (const id of ["AAAAAAAAAAAAAAAAAAAAA", "short", "..%2F..%2Fetc"]) {
    const res = await page.goto(`/n/${id}`);
    expect(res?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "These notes don't exist" })).toBeVisible();
  }
});

test("transcript-only: says so, keeps the full transcript, no notes sections", async ({ page }) => {
  const res = await page.goto(`/n/${TRANSCRIPT_ONLY}`);
  expect(res?.status()).toBe(200);
  await expect(page.getByTestId("transcript-only")).toContainText("couldn't generate notes");
  await expect(page.getByRole("heading", { name: "Summary" })).toHaveCount(0);
  await expect(page.locator("section[aria-labelledby=transcript] li")).toHaveCount(3);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await expectNoInputs(page);
});

test("pending: shows the waiting message and refreshes itself", async ({ page }) => {
  await page.goto(`/n/${PENDING}`);
  await expect(page.getByTestId("pending")).toBeVisible();
  await expect(page.locator('meta[http-equiv="refresh"]')).toHaveCount(1);
});
