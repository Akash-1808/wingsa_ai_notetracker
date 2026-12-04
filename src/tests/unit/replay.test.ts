import { describe, expect, it, vi } from "vitest";
import { startReplay, type ReplayDeps } from "@/lib/audio/replay";
import type { FrameHandler, ReplayTap } from "@/lib/audio/webaudio";
import type { AudioChunk } from "@/types/shared";

function setup(over: Partial<ReplayDeps> = {}) {
  let onFrame!: FrameHandler;
  let onEnded!: () => void;
  const tap: ReplayTap = { durationSec: 60, close: vi.fn(async () => {}) };
  const deps: ReplayDeps = {
    openReplayTap: vi.fn(async (_url, _playOut, f, e) => {
      onFrame = f;
      onEnded = e;
      return tap;
    }),
    now: () => 3000,
    ...over,
  };
  const chunks: AudioChunk[] = [];
  const ended = vi.fn();
  const opts = { onChunk: (c: AudioChunk) => chunks.push(c), onEnded: ended };
  return { deps, tap, chunks, ended, opts, frame: (f: Float32Array, r = 16000) => onFrame(f, r), end: () => onEnded() };
}

describe("startReplay", () => {
  it("feeds chunks through the same path as live audio, tagged as the microphone", async () => {
    const s = setup();
    await startReplay(s.opts, s.deps);
    s.frame(new Float32Array(3200));
    s.frame(new Float32Array(9600), 48000);
    expect(s.chunks.map((c) => c.source)).toEqual(["mic", "mic"]);
    expect(s.chunks.map((c) => c.pcm16.length)).toEqual([3200, 3200]);
  });

  it("plays out loud by default and loads the default sample", async () => {
    const s = setup();
    await startReplay(s.opts, s.deps);
    expect(s.deps.openReplayTap).toHaveBeenCalledWith("/sample/meeting.wav", true, expect.any(Function), expect.any(Function));
  });

  it("honours url and playOut", async () => {
    const s = setup();
    await startReplay({ ...s.opts, url: "/x.wav", playOut: false }, s.deps);
    expect(s.deps.openReplayTap).toHaveBeenCalledWith("/x.wav", false, expect.any(Function), expect.any(Function));
  });

  it("reports the duration and calls onEnded exactly once when the file ends", async () => {
    const s = setup();
    const session = await startReplay(s.opts, s.deps);
    expect(session.durationSec).toBe(60);
    s.end();
    s.end();
    expect(s.ended).toHaveBeenCalledTimes(1);
  });

  it("stop() closes the tap and suppresses a later onEnded", async () => {
    const s = setup();
    const session = await startReplay(s.opts, s.deps);
    await session.stop();
    s.end();
    expect(s.tap.close).toHaveBeenCalledTimes(1);
    expect(s.ended).not.toHaveBeenCalled();
  });

  it("maps any load failure to REPLAY_LOAD_FAILED and keeps the cause", async () => {
    const cause = new Error("HTTP 404");
    const s = setup({ openReplayTap: vi.fn(async () => Promise.reject(cause)) });
    await expect(startReplay(s.opts, s.deps)).rejects.toMatchObject({ code: "REPLAY_LOAD_FAILED", cause });
  });
});
