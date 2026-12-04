import { describe, expect, it, vi } from "vitest";
import { scriptedMeeting } from "@/fixtures/transcriptStream";
import { AppError } from "@/lib/errors";
import { MockSttProvider } from "@/lib/stt/mock";
import { createSttProvider, RoutedProvider } from "@/lib/stt/provider";
import { fetchSttToken } from "@/lib/stt/token-client";
import type { AudioChunk, SttConnectOptions, SttResult } from "@/types/shared";

const opts: SttConnectOptions = { sessionId: "s", source: "mic", language: "en", diarize: true, resume: false };
const secChunk = (sec: number): AudioChunk => ({
  source: "mic",
  pcm16: new Int16Array(Math.round(sec * 16000)),
  capturedAtMs: 0,
  durationMs: sec * 1000,
});

async function feed(p: MockSttProvider, seconds: number, step = 0.2) {
  for (let t = 0; t < seconds - 1e-9; t += step) p.sendAudio(secChunk(step));
}

describe("MockSttProvider", () => {
  it("replays the script against the audio clock, interim before final, same segmentId", async () => {
    const p = new MockSttProvider();
    const got: SttResult[] = [];
    p.onResult((r) => got.push(r));
    await p.connect(opts);
    const first = scriptedMeeting.lines[0];
    await feed(p, first.endSec + 0.2);
    const mine = got.filter((r) => r.segmentId === "s0");
    expect(mine.at(-1)).toMatchObject({ isFinal: true, text: first.text, speaker: first.speaker });
    expect(mine.slice(0, -1).every((r) => !r.isFinal && r.speaker === null)).toBe(true);
    expect(mine.length).toBeGreaterThan(2);
  });

  it("emits nothing before the audio has arrived", async () => {
    const p = new MockSttProvider();
    const got: SttResult[] = [];
    p.onResult((r) => got.push(r));
    await p.connect(opts);
    await feed(p, scriptedMeeting.lines[0].startSec - 0.4);
    expect(got).toHaveLength(0);
  });

  it("hides speakers when not diarizing, and tags the requested source", async () => {
    const p = new MockSttProvider();
    const got: SttResult[] = [];
    p.onResult((r) => got.push(r));
    await p.connect({ ...opts, diarize: false, source: "tab" });
    await feed(p, scriptedMeeting.lines[0].endSec + 0.2);
    expect(got.every((r) => r.speaker === null && r.source === "tab")).toBe(true);
  });

  it("speed 10 makes the script run ten times faster", async () => {
    const p = new MockSttProvider({ speed: 10 });
    const got: SttResult[] = [];
    p.onResult((r) => got.push(r));
    await p.connect(opts);
    await feed(p, scriptedMeeting.lines[0].endSec / 10 + 0.2);
    expect(got.some((r) => r.isFinal && r.segmentId === "s0")).toBe(true);
  });

  it("finish finalizes a line that is in progress, then closes", async () => {
    const p = new MockSttProvider();
    const got: SttResult[] = [];
    const statuses: string[] = [];
    p.onResult((r) => got.push(r));
    p.onStatus((s) => statuses.push(s));
    await p.connect(opts);
    const l = scriptedMeeting.lines[0];
    await feed(p, (l.startSec + l.endSec) / 2);
    expect(got.at(-1)?.isFinal).toBe(false);
    await p.finish();
    expect(got.at(-1)).toMatchObject({ isFinal: true, text: l.text });
    expect(statuses.at(-1)).toBe("closed");
  });

  it("ignores audio after close", async () => {
    const p = new MockSttProvider();
    const got: SttResult[] = [];
    p.onResult((r) => got.push(r));
    await p.connect(opts);
    p.close();
    await feed(p, 30);
    expect(got).toHaveLength(0);
  });
});

describe("fetchSttToken", () => {
  const res = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

  it("posts the session and source, returns the parsed response", async () => {
    const f = vi.fn(async () => res({ provider: "whisper", token: "t", expiresAt: 5, wsUrl: "ws://x" }));
    const out = await fetchSttToken("sess", "tab", f as unknown as typeof fetch);
    expect(out).toEqual({ provider: "whisper", token: "t", expiresAt: 5, wsUrl: "ws://x" });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/stt-token");
    expect(JSON.parse(init.body as string)).toEqual({ sessionId: "sess", source: "tab" });
  });

  it.each([
    ["a network error", () => Promise.reject(new Error("offline"))],
    ["HTTP 429", async () => res({ error: "RATE_LIMITED" }, 429)],
    ["HTTP 500", async () => res({ error: "x" }, 500)],
    ["a body that is not a token response", async () => res({ provider: "nope" })],
  ])("%s is STT_TOKEN_FAILED", async (_n, impl) => {
    await expect(fetchSttToken("s", "mic", impl as unknown as typeof fetch)).rejects.toMatchObject({
      code: "STT_TOKEN_FAILED",
    });
  });
});

describe("RoutedProvider / createSttProvider", () => {
  it("uses the mock when the server says mock", async () => {
    const fetchToken = vi.fn(async () => ({ provider: "mock" as const }));
    const p = createSttProvider({ fetchToken, mockSpeed: 1 });
    const got: SttResult[] = [];
    p.onResult((r) => got.push(r));
    await p.connect(opts);
    for (let t = 0; t < scriptedMeeting.lines[0].endSec + 0.2; t += 0.2) p.sendAudio(secChunk(0.2));
    expect(got.some((r) => r.isFinal)).toBe(true);
    expect(fetchToken).toHaveBeenCalledWith("s", "mic");
  });

  it("a token failure surfaces as STT_TOKEN_FAILED from connect", async () => {
    const p = createSttProvider({
      fetchToken: async () => {
        throw new AppError("STT_TOKEN_FAILED");
      },
    });
    await expect(p.connect(opts)).rejects.toMatchObject({ code: "STT_TOKEN_FAILED" });
  });

  it("callbacks registered before connect reach the delegate", async () => {
    const r = new RoutedProvider({ fetchToken: async () => ({ provider: "mock" }), mockSpeed: 1 });
    const statuses: string[] = [];
    r.onStatus((s) => statuses.push(s));
    await r.connect(opts);
    expect(statuses).toContain("open");
  });
});
