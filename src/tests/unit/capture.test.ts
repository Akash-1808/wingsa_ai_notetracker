import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startCapture, type CaptureDeps } from "@/lib/audio/capture";
import type { FrameHandler, Tap } from "@/lib/audio/webaudio";
import { AppError } from "@/lib/errors";
import type { AudioChunk } from "@/types/shared";

class FakeTrack extends EventTarget {
  stopped = false;
  constructor(readonly kind: "audio" | "video") {
    super();
  }
  stop() {
    this.stopped = true;
  }
  end() {
    this.dispatchEvent(new Event("ended"));
  }
}

function fakeStream(audio: number, video = 0) {
  const a = Array.from({ length: audio }, () => new FakeTrack("audio"));
  const v = Array.from({ length: video }, () => new FakeTrack("video"));
  const stream = {
    getAudioTracks: () => a,
    getVideoTracks: () => v,
    getTracks: () => [...a, ...v],
  } as unknown as MediaStream;
  return { stream, audio: a, video: v };
}

const domError = (name: string) => Object.assign(new Error(name), { name });
const frame = (n = 3200) => new Float32Array(n);

function setup(over: Partial<CaptureDeps> = {}) {
  const clock = { t: 5000 };
  const calls: string[] = [];
  const handlers = new Map<MediaStream, FrameHandler>();
  const taps: { close: ReturnType<typeof vi.fn> }[] = [];
  let deviceChange: (() => void) | undefined;

  const deps: CaptureDeps = {
    getUserMedia: vi.fn(async () => {
      calls.push("mic");
      return fakeStream(1).stream;
    }),
    getDisplayMedia: vi.fn(async () => {
      calls.push("tab");
      return fakeStream(1, 1).stream;
    }),
    openTap: vi.fn(async (stream: MediaStream, onFrame: FrameHandler): Promise<Tap> => {
      handlers.set(stream, onFrame);
      const tap = { close: vi.fn(async () => {}) };
      taps.push(tap);
      return tap;
    }),
    onDeviceChange: (cb) => {
      deviceChange = cb;
      return () => {
        deviceChange = undefined;
      };
    },
    now: () => clock.t,
    ...over,
  };
  const chunks: AudioChunk[] = [];
  const errors: AppError[] = [];
  const opts = (sources: ("mic" | "tab")[]) => ({
    sources,
    onChunk: (c: AudioChunk) => chunks.push(c),
    onError: (e: AppError) => errors.push(e),
  });
  return { deps, clock, calls, handlers, taps, chunks, errors, opts, fireDeviceChange: () => deviceChange?.() };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("startCapture: tab audio", () => {
  it("throws TAB_AUDIO_NOT_SHARED when the tab was shared without audio, and releases everything", async () => {
    const shared = fakeStream(0, 1);
    const s = setup({ getDisplayMedia: vi.fn(async () => shared.stream) });
    await expect(startCapture(s.opts(["tab"]), s.deps)).rejects.toMatchObject({ code: "TAB_AUDIO_NOT_SHARED" });
    expect(shared.video[0].stopped).toBe(true);
    expect(s.deps.openTap).not.toHaveBeenCalled();
  });

  it("with audio ticked: starts, stops the unused video track, keeps the audio track", async () => {
    const shared = fakeStream(1, 1);
    const s = setup({ getDisplayMedia: vi.fn(async () => shared.stream) });
    await startCapture(s.opts(["tab"]), s.deps);
    expect(shared.video[0].stopped).toBe(true);
    expect(shared.audio[0].stopped).toBe(false);
    expect(s.deps.getUserMedia).not.toHaveBeenCalled();
  });

  it("maps a cancelled picker to TAB_PERMISSION_DENIED", async () => {
    for (const name of ["NotAllowedError", "AbortError"]) {
      const s = setup({ getDisplayMedia: vi.fn(async () => Promise.reject(domError(name))) });
      await expect(startCapture(s.opts(["tab"]), s.deps)).rejects.toMatchObject({ code: "TAB_PERMISSION_DENIED" });
    }
  });
});

describe("startCapture: microphone", () => {
  it("maps permission errors to MIC_PERMISSION_DENIED", async () => {
    for (const name of ["NotAllowedError", "SecurityError"]) {
      const s = setup({ getUserMedia: vi.fn(async () => Promise.reject(domError(name))) });
      await expect(startCapture(s.opts(["mic"]), s.deps)).rejects.toMatchObject({ code: "MIC_PERMISSION_DENIED" });
    }
  });

  it("maps a missing or busy device to MIC_NOT_FOUND", async () => {
    for (const name of ["NotFoundError", "NotReadableError", "OverconstrainedError"]) {
      const s = setup({ getUserMedia: vi.fn(async () => Promise.reject(domError(name))) });
      await expect(startCapture(s.opts(["mic"]), s.deps)).rejects.toMatchObject({ code: "MIC_NOT_FOUND" });
    }
  });

  it("requests echo cancellation and noise suppression", async () => {
    const s = setup();
    await startCapture(s.opts(["mic"]), s.deps);
    expect(s.deps.getUserMedia).toHaveBeenCalledWith({
      audio: expect.objectContaining({ echoCancellation: true, noiseSuppression: true, channelCount: 1 }),
    });
  });

  it("reports an unusable AudioWorklet as UNSUPPORTED_BROWSER and releases the stream", async () => {
    const mic = fakeStream(1);
    const s = setup({
      getUserMedia: vi.fn(async () => mic.stream),
      openTap: vi.fn(async () => Promise.reject(new Error("addModule failed"))),
    });
    await expect(startCapture(s.opts(["mic"]), s.deps)).rejects.toMatchObject({ code: "UNSUPPORTED_BROWSER" });
    expect(mic.audio[0].stopped).toBe(true);
  });
});

describe("startCapture: both sources", () => {
  it("asks for the tab first, then the microphone, regardless of the order given", async () => {
    const s = setup();
    await startCapture(s.opts(["mic", "tab"]), s.deps);
    expect(s.calls).toEqual(["tab", "mic"]);
  });

  it("cleans up the tab when the microphone is then denied", async () => {
    const tab = fakeStream(1, 1);
    const s = setup({
      getDisplayMedia: vi.fn(async () => tab.stream),
      getUserMedia: vi.fn(async () => Promise.reject(domError("NotAllowedError"))),
    });
    await expect(startCapture(s.opts(["tab", "mic"]), s.deps)).rejects.toMatchObject({ code: "MIC_PERMISSION_DENIED" });
    expect(tab.audio[0].stopped).toBe(true);
    expect(s.taps[0].close).toHaveBeenCalledTimes(1);
  });

  it("delivers chunks tagged with the right source and increasing capturedAtMs", async () => {
    const tab = fakeStream(1, 1);
    const mic = fakeStream(1);
    const s = setup({ getDisplayMedia: vi.fn(async () => tab.stream), getUserMedia: vi.fn(async () => mic.stream) });
    await startCapture(s.opts(["tab", "mic"]), s.deps);

    s.clock.t = 1000;
    s.handlers.get(tab.stream)!(frame(), 16000);
    s.clock.t = 1000;
    s.handlers.get(mic.stream)!(frame(), 16000);
    s.clock.t = 1200;
    s.handlers.get(tab.stream)!(frame(), 16000);

    expect(s.chunks.map((c) => c.source)).toEqual(["tab", "mic", "tab"]);
    const tabChunks = s.chunks.filter((c) => c.source === "tab");
    expect(tabChunks[1].capturedAtMs).toBeGreaterThan(tabChunks[0].capturedAtMs);
    expect(tabChunks[0].capturedAtMs).toBeCloseTo(800, 5); // 1000 - 200 ms
  });

  it("passes debug info (context rate, samples and ms per frame) when asked", async () => {
    const info: unknown[] = [];
    const mic = fakeStream(1);
    const s = setup({ getUserMedia: vi.fn(async () => mic.stream) });
    await startCapture({ ...s.opts(["mic"]), onDebug: (i) => info.push(i) }, s.deps);
    s.handlers.get(mic.stream)!(frame(9600), 48000);
    expect(info).toEqual([{ source: "mic", contextRate: 48000, frameSamples: 9600, frameMs: 200 }]);
    expect(s.chunks[0].pcm16.length).toBe(3200); // downsampled to 16 kHz
  });
});

describe("startCapture: things going wrong while recording", () => {
  it("tab sharing stopped by the user ('Stop sharing' bar) -> CAPTURE_ENDED, once", async () => {
    const tab = fakeStream(1, 1);
    const s = setup({ getDisplayMedia: vi.fn(async () => tab.stream) });
    await startCapture(s.opts(["tab"]), s.deps);
    tab.audio[0].end();
    tab.audio[0].end();
    await vi.advanceTimersByTimeAsync(500);
    expect(s.errors.map((e) => e.code)).toEqual(["CAPTURE_ENDED"]);
    expect(s.errors[0].recoverable).toBe(true);
  });

  it("mic track ending right after a devicechange -> DEVICE_CHANGED", async () => {
    const mic = fakeStream(1);
    const s = setup({ getUserMedia: vi.fn(async () => mic.stream) });
    await startCapture(s.opts(["mic"]), s.deps);
    s.clock.t = 9000;
    s.fireDeviceChange();
    mic.audio[0].end();
    await vi.advanceTimersByTimeAsync(500);
    expect(s.errors.map((e) => e.code)).toEqual(["DEVICE_CHANGED"]);
  });

  it("mic track ending with no device change -> CAPTURE_ENDED", async () => {
    const mic = fakeStream(1);
    const s = setup({ getUserMedia: vi.fn(async () => mic.stream) });
    await startCapture(s.opts(["mic"]), s.deps);
    mic.audio[0].end();
    await vi.advanceTimersByTimeAsync(500);
    expect(s.errors.map((e) => e.code)).toEqual(["CAPTURE_ENDED"]);
  });

  it("one source ending does not stop the other from delivering chunks", async () => {
    const tab = fakeStream(1, 1);
    const mic = fakeStream(1);
    const s = setup({ getDisplayMedia: vi.fn(async () => tab.stream), getUserMedia: vi.fn(async () => mic.stream) });
    await startCapture(s.opts(["tab", "mic"]), s.deps);
    tab.audio[0].end();
    await vi.advanceTimersByTimeAsync(500);
    s.handlers.get(mic.stream)!(frame(), 16000);
    expect(s.chunks.map((c) => c.source)).toEqual(["mic"]);
  });
});

describe("CaptureSession.stop", () => {
  it("releases taps and tracks, and is idempotent", async () => {
    const mic = fakeStream(1);
    const s = setup({ getUserMedia: vi.fn(async () => mic.stream) });
    const session = await startCapture(s.opts(["mic"]), s.deps);
    await session.stop();
    await session.stop();
    expect(s.taps[0].close).toHaveBeenCalledTimes(1);
    expect(mic.audio[0].stopped).toBe(true);
  });

  it("still delivers the flushed tail to onChunk", async () => {
    const mic = fakeStream(1);
    let handler!: FrameHandler;
    const s = setup({
      getUserMedia: vi.fn(async () => mic.stream),
      openTap: vi.fn(async (_s, onFrame) => {
        handler = onFrame;
        return {
          close: async () => {
            handler(frame(1600), 16000); // the worklet's last partial frame arrives while closing
          },
        };
      }),
    });
    const session = await startCapture(s.opts(["mic"]), s.deps);
    await session.stop();
    expect(s.chunks).toHaveLength(1);
    expect(s.chunks[0].pcm16.length).toBe(1600);
  });

  it("does not report CAPTURE_ENDED for tracks that end because we stopped them", async () => {
    const tab = fakeStream(1, 1);
    const s = setup({ getDisplayMedia: vi.fn(async () => tab.stream) });
    const session = await startCapture(s.opts(["tab"]), s.deps);
    const stopping = session.stop();
    tab.audio[0].end(); // browsers fire 'ended' when a track is stopped from elsewhere; ours must be ignored
    await stopping;
    await vi.advanceTimersByTimeAsync(1000);
    expect(s.errors).toEqual([]);
  });

  it("rejects an empty source list", async () => {
    const s = setup();
    await expect(startCapture(s.opts([]), s.deps)).rejects.toThrow(RangeError);
  });
});
