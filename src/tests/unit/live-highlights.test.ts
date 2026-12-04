import { afterEach, describe, expect, it, vi } from "vitest";
import { parseEnv } from "@/lib/env";
import { handleLiveHighlights } from "@/lib/notes/live-highlights-route";
import { startLiveHighlights } from "@/lib/notes/live-highlights-client";
import { createRateLimiter } from "@/lib/stt/rate-limit";
import { scriptToTranscriptLines, scriptedMeeting } from "@/fixtures/transcriptStream";

const lines = scriptToTranscriptLines(scriptedMeeting).slice(0, 4);
const env = parseEnv({ LLM_PROVIDER: "gemini", GEMINI_API_KEY: "test-key" });
const generate = vi.fn(async () => ({ highlights: [{ label: "Key moment", line: 2 }] }));
const request = (body: unknown = { transcript: lines }, headers: Record<string, string> = {}) =>
  new Request("http://localhost:3000/api/highlights", { method: "POST", headers, body: JSON.stringify(body) });
const deps = () => ({ env, generate, limiter: createRateLimiter(2, 60_000), globalLimiter: createRateLimiter(6, 60_000) });

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("live highlights endpoint", () => {
  it("maps real line references to stable timestamps and ids", async () => {
    const options = deps();
    const first = await handleLiveHighlights(request(), options);
    const second = await handleLiveHighlights(request(), options);
    expect(first.status).toBe(200);
    const body = await first.json();
    expect(body).toMatchObject({ enabled: true, highlights: [{ id: expect.stringMatching(/^ai-/), timestampMs: lines[1].startMs, label: "Key moment" }] });
    expect(await second.json()).toEqual(body);
  });

  it("rejects foreign origins and too many requests before invoking Gemini", async () => {
    const options = deps();
    const before = generate.mock.calls.length;
    expect((await handleLiveHighlights(request(undefined, { origin: "https://evil.example" }), options)).status).toBe(403);
    expect(generate.mock.calls.length).toBe(before);
    await handleLiveHighlights(request(), options);
    await handleLiveHighlights(request(), options);
    const limited = await handleLiveHighlights(request(), options);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBe("60");
    expect(generate.mock.calls.length).toBe(before + 2);
  });

  it("rejects interim lines and bounds both body and line count", async () => {
    for (const body of [
      { transcript: [{ ...lines[0], isFinal: false }] },
      { transcript: Array(101).fill(lines[0]) },
      { transcript: [] },
    ]) {
      expect((await handleLiveHighlights(request(body), deps())).status).toBe(400);
    }
    expect((await handleLiveHighlights(request({}, { "content-length": String(256 * 1024 + 1) }), deps())).status).toBe(413);
    expect((await handleLiveHighlights(request({ text: "x".repeat(256 * 1024) }), deps())).status).toBe(413);
  });

  it("is explicitly disabled for offline mode rather than inventing live insights", async () => {
    const response = await handleLiveHighlights(request(), { ...deps(), env: parseEnv({}) });
    expect(await response.json()).toEqual({ enabled: false, highlights: [] });
  });

  it("fails visibly on invalid citations or provider errors without leaking content", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const generator of [
      async () => ({ highlights: [{ label: "Wrong", line: 99 }] }),
      async () => { throw new Error("secret transcript"); },
    ]) {
      const response = await handleLiveHighlights(request(), { ...deps(), generate: generator });
      expect(response.status).toBe(502);
      expect(await response.text()).toBe('{"error":"HIGHLIGHTS_FAILED"}');
    }
  });
});

describe("live highlights scheduling", () => {
  function setup() {
    vi.useFakeTimers();
    const onHighlights = vi.fn(async () => {});
    const onState = vi.fn();
    let transcript = lines.slice(0, 3);
    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({
      enabled: true, highlights: [{ id: "ai-one", timestampMs: lines[1].startMs, label: "Key moment" }],
    }));
    const stop = startLiveHighlights({ getLines: () => transcript, onHighlights, onState, fetch });
    return { fetch, onHighlights, onState, stop, setLines: (value: typeof lines) => { transcript = value; } };
  }

  it("waits a minute, avoids overlapping or unchanged requests, and only sends final lines", async () => {
    const s = setup();
    s.setLines([...lines.slice(0, 3), { ...lines[3], isFinal: false }]);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(s.fetch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(s.fetch).toHaveBeenCalledTimes(1);
    expect(s.onHighlights).toHaveBeenCalledWith([{ id: "ai-one", timestampMs: lines[1].startMs, label: "Key moment" }]);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(s.fetch).toHaveBeenCalledTimes(1);
    s.setLines(lines);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.fetch).toHaveBeenCalledTimes(2);
    s.stop();
  });

  it("surfaces quota failures and retries later, never falls back to fake highlights", async () => {
    const s = setup();
    s.fetch.mockResolvedValueOnce(Response.json({ error: "RATE_LIMITED" }, { status: 429 }));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.onState).toHaveBeenLastCalledWith("error");
    expect(s.onHighlights).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.onState).toHaveBeenLastCalledWith("ready");
    s.stop();
  });

  it("disables further polling when Gemini is not configured", async () => {
    const s = setup();
    s.fetch.mockResolvedValueOnce(Response.json({ enabled: false, highlights: [] }));
    await vi.advanceTimersByTimeAsync(180_000);
    expect(s.fetch).toHaveBeenCalledTimes(1);
    expect(s.onState).toHaveBeenLastCalledWith("disabled");
    s.stop();
  });

  it("ignores an in-flight response when recording stops", async () => {
    const s = setup();
    let resolve!: (value: Response) => void;
    s.fetch.mockImplementationOnce(() => new Promise<Response>((r) => { resolve = r; }));
    await vi.advanceTimersByTimeAsync(180_000);
    expect(s.fetch).toHaveBeenCalledTimes(1);
    s.stop();
    resolve(Response.json({ enabled: true, highlights: [{ id: "ai-one", timestampMs: lines[1].startMs }] }));
    await vi.advanceTimersByTimeAsync(120_000);
    expect(s.onHighlights).not.toHaveBeenCalled();
    expect(s.fetch).toHaveBeenCalledTimes(1);
  });

  it("waits for three final lines, caps the recent window at 100 and rejects invalid output", async () => {
    const s = setup();
    s.setLines(lines.slice(0, 2));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.fetch).not.toHaveBeenCalled();
    s.setLines(Array.from({ length: 110 }, (_, i) => ({ ...lines[0], id: `line-${i}`, startMs: i * 1000 })));
    s.fetch.mockResolvedValueOnce(Response.json({ enabled: true, highlights: [{ id: "manual", timestampMs: 10000 }] }));
    await vi.advanceTimersByTimeAsync(60_000);
    const sent = JSON.parse(String(s.fetch.mock.calls[0][1]?.body)).transcript;
    expect(sent).toHaveLength(100);
    expect(sent[0].id).toBe("line-10");
    expect(s.onState).toHaveBeenLastCalledWith("error");
    expect(s.onHighlights).not.toHaveBeenCalled();
    s.stop();
  });
});
