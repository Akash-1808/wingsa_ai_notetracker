import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
import { AppError } from "@/lib/errors";
import { RecordingSession, type RecorderDeps } from "@/lib/session/recorder";
import { openPersistence } from "@/lib/transcript/persist";
import type {
  AudioChunk,
  AudioSource,
  SttConnectOptions,
  SttProvider,
  SttResult,
  SttStatus,
} from "@/types/shared";
import type { CaptureOptions } from "@/lib/audio/capture";
import type { ReplayOptions } from "@/lib/audio/replay";

class FakeProvider implements SttProvider {
  log: string[] = [];
  audio: number[] = [];
  connectOpts: SttConnectOptions | null = null;
  failConnect: AppError | null = null;
  private r: Array<(r: SttResult) => void> = [];
  private e: Array<(e: AppError) => void> = [];
  private s: Array<(s: SttStatus) => void> = [];
  constructor(private readonly events: string[]) {}
  async connect(o: SttConnectOptions) {
    this.connectOpts = o;
    this.events.push(`connect:${o.source}`);
    await Promise.resolve();
    if (this.failConnect) throw this.failConnect;
    this.s.forEach((cb) => cb("open"));
  }
  sendAudio(c: AudioChunk) {
    this.audio.push(c.pcm16[0]);
  }
  async finish() {
    this.events.push("provider.finish");
  }
  close() {
    this.events.push("provider.close");
  }
  onResult(cb: (r: SttResult) => void) {
    this.r.push(cb);
  }
  onError(cb: (e: AppError) => void) {
    this.e.push(cb);
  }
  onStatus(cb: (s: SttStatus) => void) {
    this.s.push(cb);
  }
  say(r: Partial<SttResult> & { segmentId: string; text: string; isFinal: boolean }) {
    this.r.forEach((cb) => cb({ source: "mic", startSec: 0, endSec: 1, speaker: null, ...r }));
  }
  status(s: SttStatus) {
    this.s.forEach((cb) => cb(s));
  }
  error(e: AppError) {
    this.e.forEach((cb) => cb(e));
  }
}

let dbN = 0;

function setup(over: Partial<RecorderDeps> = {}) {
  const events: string[] = [];
  const providers: FakeProvider[] = [];
  let clock = 1000;
  let capOpts!: CaptureOptions;
  let repOpts!: ReplayOptions;
  const capture = { stop: vi.fn(async () => void events.push("capture.stop")) };
  const replay = { durationSec: 60, stop: vi.fn(async () => void events.push("replay.stop")) };
  const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    void init;
    const u = String(url);
    if (u === "/api/meetings") return Response.json({ id: "M".repeat(21), url: `http://x/n/${"M".repeat(21)}` }, { status: 201 });
    return Response.json({ status: "ready", notes: null, notesError: null, summarizeMs: 5 });
  });
  const dbName = `rec-test-${++dbN}`;
  const deps: Partial<RecorderDeps> = {
    assertSupport: vi.fn(),
    startCapture: vi.fn(async (o: CaptureOptions) => {
      capOpts = o;
      events.push("capture.start");
      return capture;
    }),
    startReplay: vi.fn(async (o: ReplayOptions) => {
      repOpts = o;
      return replay;
    }),
    createProvider: () => {
      const p = new FakeProvider(events);
      providers.push(p);
      return p;
    },
    openPersistence: () => openPersistence(dbName),
    fetch: fetchMock as unknown as typeof fetch,
    now: () => clock,
    epochNow: () => 1_800_000_000_000,
    newSessionId: () => "sess-1",
    newHighlightId: () => `h${events.length}`,
    finishTimeoutMs: 50,
    schedule: (fn) => fn(),
    log: () => {},
    ...over,
  };
  const rec = new RecordingSession(deps);
  const chunk = (id: number, source: AudioSource = "mic", capturedAtMs = clock): AudioChunk => ({
    source,
    pcm16: new Int16Array([id]),
    capturedAtMs,
    durationMs: 200,
  });
  return {
    rec,
    events,
    providers,
    capture,
    replay,
    fetchMock,
    deps,
    dbName,
    chunk,
    cap: () => capOpts,
    rep: () => repOpts,
    tick: (ms: number) => (clock += ms),
  };
}

const snap = (r: RecordingSession) => r.getSnapshot();

it("persists live AI highlights once, retains manual markers and uploads both on Stop", async () => {
  const s = setup();
  await s.rec.start({ sources: ["mic"], language: null });
  s.providers[0].say({ segmentId: "s1", text: "We agreed.", isFinal: true, startSec: 1 });
  s.rec.highlight("Manual marker");
  const item = { id: "ai-line", timestampMs: 1000, label: "A decision" };
  await s.rec.addAiHighlights([item]);
  await s.rec.addAiHighlights([item]);
  expect(snap(s.rec).highlights).toHaveLength(2);
  const db = await openPersistence(s.dbName);
  expect((await db.getSession("sess-1"))?.highlights).toHaveLength(2);
  db.close();
  await s.rec.stop();
  const call = s.fetchMock.mock.calls.find(([url]) => url === "/api/meetings");
  expect(JSON.parse(String(call?.[1]?.body)).highlights).toContainEqual(item);
  await s.rec.addAiHighlights([{ id: "ai-late", timestampMs: 1000 }]);
  expect(snap(s.rec).highlights).toHaveLength(2);
});

it("reports AI highlight storage failures and allows the same result to be saved on retry", async () => {
  const persistence = await openPersistence(`ai-save-${++dbN}`);
  const add = vi.spyOn(persistence, "addHighlight").mockRejectedValueOnce(new Error("storage full"));
  const s = setup({ openPersistence: async () => persistence });
  await s.rec.start({ sources: ["mic"], language: null });
  s.providers[0].say({ segmentId: "s1", text: "We agreed.", isFinal: true, startSec: 1 });
  const item = { id: "ai-line", timestampMs: 1000, label: "A decision" };
  await expect(s.rec.addAiHighlights([item])).rejects.toMatchObject({ code: "SAVE_FAILED" });
  expect(snap(s.rec).errors.some((error) => error.code === "SAVE_FAILED")).toBe(true);
  expect(snap(s.rec).highlights).toEqual([]);
  await s.rec.addAiHighlights([item, item, { id: "ai-invalid", timestampMs: 9999 }]);
  expect(snap(s.rec).highlights).toEqual([item]);
  expect(add).toHaveBeenCalledTimes(2);
  await s.rec.stop();
});

describe("start", () => {
  it("captures, connects one provider per source, and reaches recording", async () => {
    const s = setup();
    await s.rec.start({ sources: ["mic"], language: "en" });
    expect(snap(s.rec).state).toBe("recording");
    expect(s.providers).toHaveLength(1);
    expect(s.providers[0].connectOpts).toMatchObject({ sessionId: "sess-1", source: "mic", language: "en", diarize: true, resume: false });
    expect(s.events.indexOf("capture.start")).toBeLessThan(s.events.indexOf("connect:mic"));
    expect(snap(s.rec).connection).toBe("live");
  });

  it("two sources: diarization off, one provider each", async () => {
    const s = setup();
    await s.rec.start({ sources: ["mic", "tab"], language: null });
    expect(s.providers.map((p) => [p.connectOpts?.source, p.connectOpts?.diarize])).toEqual([["mic", false], ["tab", false]]);
    expect(s.providers[0].connectOpts?.language).toBeNull();
  });

  it("the browser support check runs first, with needsTab", async () => {
    const s = setup();
    await s.rec.start({ sources: ["mic", "tab"], language: null });
    expect(s.deps.assertSupport).toHaveBeenCalledWith({ needsTab: true });
  });

  it("an unsupported browser fails the start and touches nothing", async () => {
    const s = setup({
      assertSupport: () => {
        throw new AppError("UNSUPPORTED_BROWSER");
      },
    });
    await s.rec.start({ sources: ["mic"], language: null });
    expect(snap(s.rec).state).toBe("failed");
    expect(snap(s.rec).errors[0].code).toBe("UNSUPPORTED_BROWSER");
    expect(s.deps.startCapture).not.toHaveBeenCalled();
  });

  it("a capture failure (permission denied) fails the start with that error", async () => {
    const s = setup({
      startCapture: async () => {
        throw new AppError("MIC_PERMISSION_DENIED");
      },
    });
    await s.rec.start({ sources: ["mic"], language: null });
    expect(snap(s.rec)).toMatchObject({ state: "failed" });
    expect(snap(s.rec).errors.map((e) => e.code)).toEqual(["MIC_PERMISSION_DENIED"]);
    expect(s.providers).toHaveLength(0);
  });

  it("an STT connect failure stops the capture, closes providers, discards the saved session, and reports the error", async () => {
    const s = setup();
    s.deps.createProvider = () => {
      const p = new FakeProvider(s.events);
      p.failConnect = new AppError("STT_BUSY");
      s.providers.push(p);
      return p;
    };
    const rec = new RecordingSession(s.deps);
    await rec.start({ sources: ["mic"], language: null });
    expect(snap(rec)).toMatchObject({ state: "failed" });
    expect(snap(rec).errors.map((e) => e.code)).toEqual(["STT_BUSY"]);
    expect(s.capture.stop).toHaveBeenCalled();
    expect(s.events).toContain("provider.close");
    const p = await openPersistence(s.dbName);
    expect(await p.findUnfinished()).toBeNull(); // nothing left to "resume"
  });

  it("can start again after a failed start", async () => {
    let first = true;
    const s = setup({
      startCapture: async () => {
        if (first) {
          first = false;
          throw new AppError("MIC_NOT_FOUND");
        }
        return { stop: async () => {} };
      },
    });
    await s.rec.start({ sources: ["mic"], language: null });
    expect(snap(s.rec).state).toBe("failed");
    await s.rec.start({ sources: ["mic"], language: null });
    expect(snap(s.rec).state).toBe("recording");
    expect(snap(s.rec).errors).toEqual([]);
  });

  it("works without IndexedDB (persistence unavailable)", async () => {
    const s = setup({ openPersistence: async () => null });
    await s.rec.start({ sources: ["mic"], language: null });
    expect(snap(s.rec).state).toBe("recording");
  });

  it("replay plays the sample as the microphone, with diarization on", async () => {
    const s = setup();
    await s.rec.start({ sources: "replay", language: "en" });
    expect(s.deps.startReplay).toHaveBeenCalled();
    expect(s.deps.startCapture).not.toHaveBeenCalled();
    expect(snap(s.rec)).toMatchObject({ mode: "replay", sources: ["mic"], state: "recording" });
    expect(s.providers[0].connectOpts).toMatchObject({ source: "mic", diarize: true });
    s.rep().onEnded();
    expect(snap(s.rec).replayEnded).toBe(true);
  });
});

describe("audio and transcript", () => {
  it("audio captured while the provider was connecting is delivered first, in order", async () => {
    const s = setup();
    const started = s.rec.start({ sources: ["mic"], language: null });
    await Promise.resolve(); // capture has started, provider connect is in flight
    await vi.waitFor(() => expect(s.events).toContain("capture.start"));
    s.cap().onChunk(s.chunk(1));
    s.cap().onChunk(s.chunk(2));
    await started;
    s.cap().onChunk(s.chunk(3));
    expect(s.providers[0].audio).toEqual([1, 2, 3]);
  });

  it("results build transcript lines, with the diarization speaker", async () => {
    const s = setup();
    await s.rec.start({ sources: ["mic"], language: null });
    s.providers[0].say({ segmentId: "s0", text: "hel", isFinal: false });
    expect(snap(s.rec).lines).toMatchObject([{ text: "hel", isFinal: false }]);
    s.providers[0].say({ segmentId: "s0", text: "hello", isFinal: true, speaker: 0 });
    expect(snap(s.rec).lines).toMatchObject([{ text: "hello", isFinal: true, speaker: "Speaker 1" }]);
    expect(snap(s.rec).speakers).toEqual({ "spk:0": "Speaker 1" });
  });

  it("two sources are labelled by source", async () => {
    const s = setup();
    await s.rec.start({ sources: ["mic", "tab"], language: null });
    s.providers[0].say({ segmentId: "s0", text: "me", isFinal: true, source: "mic" });
    s.providers[1].say({ segmentId: "s0", text: "them", isFinal: true, source: "tab" });
    expect(snap(s.rec).lines.map((l) => l.speaker).sort()).toEqual(["Remote", "You"]);
  });

  it("rename updates every line", async () => {
    const s = setup();
    await s.rec.start({ sources: ["mic"], language: null });
    s.providers[0].say({ segmentId: "s0", text: "a", isFinal: true, speaker: 0 });
    s.providers[0].say({ segmentId: "s1", text: "b", isFinal: true, speaker: 0, startSec: 2, endSec: 3 });
    s.rec.rename("spk:0", "Asha");
    expect(snap(s.rec).lines.map((l) => l.speaker)).toEqual(["Asha", "Asha"]);
  });

  it("highlight records the time since the recording started and keeps order", async () => {
    const s = setup();
    await s.rec.start({ sources: ["mic"], language: null });
    s.tick(5000);
    s.rec.highlight();
    s.tick(2500);
    s.rec.highlight("decision");
    expect(snap(s.rec).highlights).toMatchObject([{ timestampMs: 5000 }, { timestampMs: 7500, label: "decision" }]);
  });

  it("highlight does nothing when not recording", () => {
    const s = setup();
    s.rec.highlight();
    expect(snap(s.rec).highlights).toEqual([]);
  });

  it("a capture error becomes a banner and recording continues", async () => {
    const s = setup();
    await s.rec.start({ sources: ["mic"], language: null });
    s.cap().onError(new AppError("DEVICE_CHANGED"));
    expect(snap(s.rec).state).toBe("recording");
    expect(snap(s.rec).errors.map((e) => e.code)).toEqual(["DEVICE_CHANGED"]);
    s.rec.dismissError("DEVICE_CHANGED");
    expect(snap(s.rec).errors).toEqual([]);
  });

  it("a connection drop shows the reconnecting state and clears when live again", async () => {
    const s = setup();
    await s.rec.start({ sources: ["mic"], language: null });
    s.providers[0].status("reconnecting");
    s.providers[0].error(new AppError("STT_CONNECTION_LOST"));
    expect(snap(s.rec).connection).toBe("reconnecting");
    expect(snap(s.rec).errors.map((e) => e.code)).toEqual(["STT_CONNECTION_LOST"]);
    s.providers[0].status("open");
    expect(snap(s.rec).connection).toBe("live");
    expect(snap(s.rec).errors).toEqual([]);
  });

  it("giving up shows unavailable but keeps the transcript", async () => {
    const s = setup();
    await s.rec.start({ sources: ["mic"], language: null });
    s.providers[0].say({ segmentId: "s0", text: "kept", isFinal: true });
    s.providers[0].error(new AppError("STT_GAVE_UP"));
    expect(snap(s.rec).connection).toBe("unavailable");
    expect(snap(s.rec).lines).toHaveLength(1);
  });
});

describe("stop", () => {
  it("stops capture, then finishes providers, then saves, then asks for notes", async () => {
    const s = setup();
    await s.rec.start({ sources: ["mic"], language: null });
    s.providers[0].say({ segmentId: "s0", text: "done line", isFinal: true, speaker: 0 });
    s.providers[0].say({ segmentId: "s1", text: "still grey", isFinal: false, startSec: 2, endSec: 3 });
    s.rec.highlight("x");
    s.tick(4000);
    await s.rec.stop();

    expect(s.events.indexOf("capture.stop")).toBeLessThan(s.events.indexOf("provider.finish"));
    const urls = s.fetchMock.mock.calls.map((c) => String(c[0]));
    expect(urls).toEqual(["/api/meetings", `/api/meetings/${"M".repeat(21)}/summarize`]);

    const body = JSON.parse(String((s.fetchMock.mock.calls[0][1] as RequestInit).body));
    expect(body.transcript.map((l: { text: string; isFinal: boolean }) => [l.text, l.isFinal])).toEqual([
      ["done line", true],
      ["still grey", true], // an open interim becomes final at Stop
    ]);
    expect(body.speakers).toEqual({ "spk:0": "Speaker 1" });
    expect(body.highlights).toHaveLength(1);
    expect(body.durationMs).toBe(4000);

    expect(snap(s.rec)).toMatchObject({ state: "done", retryStage: null });
    expect(snap(s.rec).link).toMatchObject({ id: "M".repeat(21), status: "ready", stopToNotesMs: 0 });
  });

  it("measures stop-to-notes from the moment Stop was pressed", async () => {
    let clock = 0;
    const s2 = setup({
      now: () => clock,
      fetch: (async (url: string | URL | Request) => {
        clock += String(url).endsWith("summarize") ? 6200 : 300;
        return String(url) === "/api/meetings"
          ? Response.json({ id: "M".repeat(21), url: "http://x/n/M" }, { status: 201 })
          : Response.json({ status: "ready" });
      }) as unknown as typeof fetch,
    });
    await s2.rec.start({ sources: ["mic"], language: null });
    clock = 10_000;
    await s2.rec.stop();
    expect(snap(s2.rec).link?.stopToNotesMs).toBe(6500);
  });

  it("does not wait forever for a provider that never finishes", async () => {
    const s = setup();
    await s.rec.start({ sources: ["mic"], language: null });
    s.providers[0].finish = () => new Promise(() => {});
    await s.rec.stop();
    expect(snap(s.rec).state).toBe("done");
  });

  it("is ignored unless recording, and a second Stop does nothing", async () => {
    const s = setup();
    await s.rec.stop();
    expect(s.fetchMock).not.toHaveBeenCalled();
    await s.rec.start({ sources: ["mic"], language: null });
    await Promise.all([s.rec.stop(), s.rec.stop()]);
    expect(s.fetchMock.mock.calls.filter((c) => String(c[0]) === "/api/meetings")).toHaveLength(1);
  });

  it("a failed save keeps the transcript, shows SAVE_FAILED and retries from the save", async () => {
    let fail = true;
    const s = setup({
      fetch: (async (url: string | URL | Request) => {
        if (String(url) === "/api/meetings") {
          return fail ? new Response("nope", { status: 500 }) : Response.json({ id: "M".repeat(21), url: "http://x/n/M" }, { status: 201 });
        }
        return Response.json({ status: "ready" });
      }) as unknown as typeof fetch,
    });
    await s.rec.start({ sources: ["mic"], language: null });
    s.providers[0].say({ segmentId: "s0", text: "precious", isFinal: true });
    await s.rec.stop();
    expect(snap(s.rec)).toMatchObject({ state: "done", retryStage: "save", link: null });
    expect(snap(s.rec).errors.map((e) => e.code)).toEqual(["SAVE_FAILED"]);
    expect(snap(s.rec).lines).toHaveLength(1);
    // still safe in the browser
    const p = await openPersistence(s.dbName);
    expect((await p.getLines("sess-1")).map((l) => l.text)).toEqual(["precious"]);
    expect((await p.findUnfinished())?.status).toBe("stopped");

    fail = false;
    await s.rec.retry();
    expect(snap(s.rec).link?.status).toBe("ready");
    expect(snap(s.rec).errors).toEqual([]);
    expect((await p.getSession("sess-1"))?.status).toBe("submitted");
  });

  it("a failed summarize still gives the link, with NOTES_FAILED and a retry that succeeds", async () => {
    let fail = true;
    const s = setup({
      fetch: (async (url: string | URL | Request) => {
        if (String(url) === "/api/meetings") return Response.json({ id: "M".repeat(21), url: "http://x/n/M" }, { status: 201 });
        return fail ? new Response("x", { status: 502 }) : Response.json({ status: "ready" });
      }) as unknown as typeof fetch,
    });
    await s.rec.start({ sources: ["mic"], language: null });
    await s.rec.stop();
    expect(snap(s.rec).link).toMatchObject({ status: "pending", stopToNotesMs: null });
    expect(snap(s.rec)).toMatchObject({ retryStage: "summarize" });
    expect(snap(s.rec).errors.map((e) => e.code)).toEqual(["NOTES_FAILED"]);
    fail = false;
    await s.rec.retry();
    expect(snap(s.rec).link?.status).toBe("ready");
    expect(snap(s.rec).errors).toEqual([]);
  });
});

describe("saved sessions", () => {
  it("resumeSaved turns saved lines into notes and marks the session submitted", async () => {
    const first = setup();
    await first.rec.start({ sources: ["mic"], language: null });
    first.providers[0].say({ segmentId: "s0", text: "saved before the crash", isFinal: true, speaker: 0 });
    first.rec.rename("spk:0", "Asha");
    first.rec.highlight("hl");
    await vi.waitFor(async () => {
      const p = await openPersistence(first.dbName);
      expect((await p.getSession("sess-1"))?.speakers).toEqual({ "spk:0": "Asha" });
      expect(await p.getLines("sess-1")).toHaveLength(1);
    });

    // "reload": a brand new recorder over the same database
    const second = setup({ openPersistence: () => openPersistence(first.dbName) });
    const row = (await (await openPersistence(first.dbName)).findUnfinished())!;
    expect(row.id).toBe("sess-1");
    await second.rec.resumeSaved(row);

    const body = JSON.parse(String((second.fetchMock.mock.calls[0][1] as RequestInit).body));
    expect(body.transcript.map((l: { text: string; speaker: string }) => [l.text, l.speaker])).toEqual([["saved before the crash", "Asha"]]);
    expect(body.speakers).toEqual({ "spk:0": "Asha" });
    expect(body.highlights).toHaveLength(1);
    expect(snap(second.rec).state).toBe("done");
    expect(snap(second.rec).link?.status).toBe("ready");
    const p = await openPersistence(first.dbName);
    expect(await p.findUnfinished()).toBeNull();
  });

  it("discardSaved deletes it", async () => {
    const s = setup();
    await s.rec.start({ sources: ["mic"], language: null });
    s.providers[0].say({ segmentId: "s0", text: "x", isFinal: true });
    await vi.waitFor(async () => expect(await (await openPersistence(s.dbName)).getLines("sess-1")).toHaveLength(1));
    const other = setup({ openPersistence: () => openPersistence(s.dbName) });
    await other.rec.discardSaved("sess-1");
    const p = await openPersistence(s.dbName);
    expect(await p.findUnfinished()).toBeNull();
    expect(await p.getLines("sess-1")).toEqual([]);
  });
});

describe("snapshots", () => {
  it("subscribers are notified and the snapshot object changes only then", async () => {
    const s = setup();
    const cb = vi.fn();
    s.rec.subscribe(cb);
    const before = snap(s.rec);
    expect(snap(s.rec)).toBe(before);
    await s.rec.start({ sources: ["mic"], language: null });
    expect(cb).toHaveBeenCalled();
    expect(snap(s.rec)).not.toBe(before);
    const mid = snap(s.rec);
    expect(snap(s.rec)).toBe(mid);
  });
});
