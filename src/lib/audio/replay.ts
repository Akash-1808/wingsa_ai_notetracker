import { AppError } from "@/lib/errors";
import type { AudioChunk } from "@/types/shared";
import { frameToChunk } from "./chunk";
import { openReplayTap, type FrameHandler, type ReplayTap } from "./webaudio";

export interface ReplayDeps {
  openReplayTap(url: string, playOut: boolean, onFrame: FrameHandler, onEnded: () => void): Promise<ReplayTap>;
  now(): number;
}

export interface ReplayOptions {
  /** Defaults to NEXT_PUBLIC_SAMPLE_AUDIO, then /sample/meeting.wav. */
  url?: string;
  /** Play the sample through the speakers so the room hears it (default true). */
  playOut?: boolean;
  onChunk(chunk: AudioChunk): void;
  /** Called once when the file has played to the end and its last chunk was delivered. Not called after stop(). */
  onEnded(): void;
}

export interface ReplaySession {
  durationSec: number;
  stop(): Promise<void>;
}

export const DEFAULT_SAMPLE_URL = process.env.NEXT_PUBLIC_SAMPLE_AUDIO || "/sample/meeting.wav";

const browserReplayDeps: ReplayDeps = { openReplayTap, now: () => performance.now() };

/**
 * Plays the sample audio file through the same worklet, chunking and 16 kHz conversion as the microphone, tagged as
 * source "mic", so the rest of the pipeline cannot tell replay from live audio.
 */
export async function startReplay(options: ReplayOptions, deps: ReplayDeps = browserReplayDeps): Promise<ReplaySession> {
  const url = options.url ?? DEFAULT_SAMPLE_URL;
  let finished = false;
  let tap: ReplayTap;
  try {
    tap = await deps.openReplayTap(
      url,
      options.playOut ?? true,
      (frame, rate) => options.onChunk(frameToChunk(frame, rate, "mic", deps.now())),
      () => {
        if (finished) return;
        finished = true;
        options.onEnded();
      },
    );
  } catch (e) {
    throw new AppError("REPLAY_LOAD_FAILED", { cause: e });
  }
  return {
    durationSec: tap.durationSec,
    async stop() {
      finished = true;
      await tap.close();
    },
  };
}
