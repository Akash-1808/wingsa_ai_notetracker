import { expect, test } from "@playwright/test";
import { expectNoInputs, openAsStranger, stopAndGetLink, waitForFinalLines } from "./helpers";

// Same path as the demo, but through the real browser WebSocket client, token fetch and wire protocol, against the
// scripted stt-server on :8766 (which replays the demo meeting against the audio clock, so this runs in real time).
test.use({ baseURL: "http://localhost:3001" });

test("lines arrive through the whisper WebSocket client, Stop finishes, notes link opens", async ({ page, browser }) => {
  const sockets: string[] = [];
  page.on("websocket", (ws) => sockets.push(ws.url()));
  const tokenResponses: { status: number; body: string }[] = [];
  page.on("response", async (r) => {
    if (r.url().endsWith("/api/stt-token")) tokenResponses.push({ status: r.status(), body: await r.text() });
  });

  await page.goto("/record?sources=mic");
  await expect(page.getByTestId("connection")).toHaveAttribute("data-connection", "live", { timeout: 30_000 });
  expect(sockets.some((u) => u.startsWith("ws://localhost:8766/ws"))).toBe(true);

  // The browser got a short-lived token, never the secret.
  expect(tokenResponses[0].status).toBe(200);
  expect(tokenResponses[0].body).not.toContain("e2e-only-secret");
  expect(JSON.parse(tokenResponses[0].body)).toMatchObject({ provider: "whisper" });

  // Two lines from two speakers, labelled from the server's speaker ids.
  await waitForFinalLines(page, 2);
  const names = new Set((await page.getByTestId("speaker-chip").allTextContents()).map((s) => s.trim()));
  expect(names).toEqual(new Set(["Speaker 1", "Speaker 2"]));

  const url = await stopAndGetLink(page);
  expect(url.startsWith("http://localhost:3001/n/")).toBe(true);

  const stranger = await openAsStranger(browser, url);
  expect(await stranger.page.locator("section[aria-labelledby=transcript] li").count()).toBeGreaterThanOrEqual(2);
  await expectNoInputs(stranger.page);
  await stranger.close();
});

test("a page from another origin cannot get a token", async ({ request }) => {
  const res = await request.post("/api/stt-token", { headers: { Origin: "https://evil.example" }, data: { sessionId: "S".repeat(21), source: "mic" } });
  expect(res.status()).toBe(403);
});
