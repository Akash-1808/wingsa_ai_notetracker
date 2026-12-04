import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppError } from "@/lib/errors";
import { WhisperProvider, type SocketLike } from "@/lib/stt/whisper";
import type { AudioChunk, SttResult, SttStatus } from "@/types/shared";

class FakeSocket implements SocketLike {
  binaryType = "blob";
  sent: Array<string | ArrayBufferView> = [];
  closedWith: number | undefined;
  onopen: SocketLike["onopen"] = null;
  onmessage: SocketLike["onmessage"] = null;
  onclose: SocketLike["onclose"] = null;
  onerror: SocketLike["onerror"] = null;
  send(d: string | ArrayBufferView) {
    this.sent.push(d);
  }
  close(code?: number) {
    this.closedWith = code;
  }
  // test helpers
  open() {
    this.onopen?.({});
  }
  say(msg: unknown) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
  drop(code = 1006) {
    this.onclose?.({ code });
  }
  get texts() {
    return this.sent.filter((s): s is string => typeof s === "string").map((s) => JSON.parse(s));
  }
  get audio() {
    return this.sent.filter((s) => typeof s !== "string");
  }
}

const token = { provider: "whisper" as const, token: "tok", expiresAt: 1, wsUrl: "ws://x/ws" };
const opts = { sessionId: "s", source: "mic" as const, language: "en", diarize: false, resume: false };
const chunk = (n = 3200): AudioChunk => ({ source: "mic", pcm16: new Int16Array(n), capturedAtMs: 0, durationMs: (n / 16000) * 1000 });

function setup(deps = {}) {
  const sock = new FakeSocket();
  const p = new WhisperProvider(token, { socketFactory: () => sock, ...deps });
  const results: SttResult[] = [];
  const errors: AppError[] = [];
  const statuses: SttStatus[] = [];
  p.onResult((r) => results.push(r));
  p.onError((e) => errors.push(e));
  p.onStatus((s) => statuses.push(s));
  return { p, sock, results, errors, statuses };
}

async function openReady(s: ReturnType<typeof setup>) {
  const connected = s.p.connect(opts);
  s.sock.open();
  s.sock.say({ type: "ready", model: "m", diarize: false });
  await connected;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("WhisperProvider connect", () => {
  it("sends start first (token in the message), then resolves on ready", async () => {
    const s = setup();
    await openReady(s);
    expect(s.sock.binaryType).toBe("arraybuffer");
    expect(s.sock.texts[0]).toMatchObject({ type: "start", token: "tok", sessionId: "s", source: "mic", resume: false });
    expect(s.statuses).toEqual(["connecting", "open"]);
  });

  it("buffers audio until ready, then sends it in order", async () => {
    const s = setup();
    const connected = s.p.connect(opts);
    s.p.sendAudio(chunk(100));
    s.p.sendAudio(chunk(200));
    s.sock.open();
    expect(s.sock.audio).toHaveLength(0);
    s.sock.say({ type: "ready", model: "m", diarize: false });
    await connected;
    expect(s.sock.audio.map((a) => (a as Int16Array).length)).toEqual([100, 200]);
  });

  it("times out waiting for ready with STT_UNAVAILABLE", async () => {
    const s = setup();
    const connected = s.p.connect(opts);
    const caught = connected.catch((e) => e);
    s.sock.open();
    await vi.advanceTimersByTimeAsync(5001);
    expect((await caught).code).toBe("STT_UNAVAILABLE");
    expect(s.statuses.at(-1)).toBe("closed");
  });

  it.each([
    ["AUTH_FAILED", "STT_TOKEN_FAILED"],
    ["BUSY", "STT_BUSY"],
    ["INTERNAL", "STT_CONNECTION_LOST"],
  ])("server error %s before ready rejects with %s", async (code, expected) => {
    const s = setup();
    const caught = s.p.connect(opts).catch((e) => e);
    s.sock.open();
    s.sock.say({ type: "error", code, message: "x" });
    expect((await caught).code).toBe(expected);
  });

  it("a socket that never opens is STT_UNAVAILABLE", async () => {
    const s = setup();
    const caught = s.p.connect(opts).catch((e) => e);
    s.sock.drop(1006);
    expect((await caught).code).toBe("STT_UNAVAILABLE");
  });

  it("a close with the busy code before ready is STT_BUSY", async () => {
    const s = setup();
    const caught = s.p.connect(opts).catch((e) => e);
    s.sock.open();
    s.sock.drop(4503);
    expect((await caught).code).toBe("STT_BUSY");
  });

  it("rejects a mock token response", async () => {
    const p = new WhisperProvider({ provider: "mock" });
    await expect(p.connect(opts)).rejects.toMatchObject({ code: "STT_TOKEN_FAILED" });
  });
});

describe("WhisperProvider streaming", () => {
  it("sends exactly the chunk's samples (a view into a bigger buffer stays a view)", async () => {
    const s = setup();
    await openReady(s);
    const big = new Int16Array(10);
    s.p.sendAudio({ ...chunk(), pcm16: big.subarray(2, 6) });
    const sent = s.sock.audio[0] as Int16Array;
    expect(sent.length).toBe(4);
  });

  it("emits results with the source added", async () => {
    const s = setup();
    await openReady(s);
    s.sock.say({ type: "result", segmentId: "s0", isFinal: true, text: "hi", startSec: 0, endSec: 1, speaker: 1 });
    expect(s.results).toEqual([
      { source: "mic", segmentId: "s0", isFinal: true, text: "hi", startSec: 0, endSec: 1, speaker: 1 },
    ]);
  });

  it("ignores unknown messages and binary frames", async () => {
    const s = setup();
    await openReady(s);
    s.sock.say({ type: "mystery" });
    s.sock.onmessage?.({ data: new ArrayBuffer(4) });
    expect(s.results).toHaveLength(0);
    expect(s.errors).toHaveLength(0);
  });

  it("pings after 10 s of no audio, not while audio flows", async () => {
    const s = setup();
    await openReady(s);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(s.sock.texts.filter((m) => m.type === "ping")).toHaveLength(1);
    s.p.sendAudio(chunk());
    await vi.advanceTimersByTimeAsync(9_000);
    s.p.sendAudio(chunk());
    await vi.advanceTimersByTimeAsync(1_000);
    expect(s.sock.texts.filter((m) => m.type === "ping")).toHaveLength(1);
  });

  it("an unexpected drop reports STT_CONNECTION_LOST once and closes", async () => {
    const s = setup();
    await openReady(s);
    s.sock.drop(1006);
    s.sock.drop(1006);
    expect(s.errors.map((e) => e.code)).toEqual(["STT_CONNECTION_LOST"]);
    expect(s.statuses.at(-1)).toBe("closed");
  });

  it("a server error after ready is reported (mapped), then the close adds nothing", async () => {
    const s = setup();
    await openReady(s);
    s.sock.say({ type: "error", code: "INTERNAL", message: "boom" });
    s.sock.drop(1011);
    expect(s.errors.map((e) => e.code)).toEqual(["STT_CONNECTION_LOST"]);
  });
});

describe("WhisperProvider finish and close", () => {
  it("finish sends `finish`, waits for `finished`, then closes cleanly with no error", async () => {
    const s = setup();
    await openReady(s);
    const done = s.p.finish();
    expect(s.sock.texts.at(-1)).toEqual({ type: "finish" });
    s.sock.say({ type: "result", segmentId: "s0", isFinal: true, text: "last", startSec: 0, endSec: 1, speaker: null });
    s.sock.say({ type: "finished" });
    await done;
    s.sock.drop(1000);
    expect(s.results).toHaveLength(1);
    expect(s.errors).toHaveLength(0);
    expect(s.sock.closedWith).toBe(1000);
    expect(s.statuses.at(-1)).toBe("closed");
  });

  it("finish gives up after 10 s without `finished`", async () => {
    const s = setup();
    await openReady(s);
    let resolved = false;
    const done = s.p.finish().then(() => (resolved = true));
    await vi.advanceTimersByTimeAsync(9900);
    expect(resolved).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    await done;
    expect(resolved).toBe(true);
    expect(s.sock.closedWith).toBe(1000);
  });

  it("no audio is sent after finish or close", async () => {
    const s = setup();
    await openReady(s);
    s.p.close();
    s.p.sendAudio(chunk());
    expect(s.sock.audio).toHaveLength(0);
    expect(s.errors).toHaveLength(0);
  });

  it("close stops the ping timer", async () => {
    const s = setup();
    await openReady(s);
    s.p.close();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(s.sock.texts.filter((m) => m.type === "ping")).toHaveLength(0);
  });
});
