import type { AudioChunk, AudioSource } from "@/types/shared";
import { floatToPcm16 } from "./pcm16";
import { downsampleTo16k } from "./resample";

/**
 * One worklet frame (mono float at the audio context's rate) to the AudioChunk the STT providers take.
 * The frame is posted when it is complete, so it started `duration` ago: capturedAtMs is the START of the audio.
 */
export function frameToChunk(
  frame: Float32Array,
  sampleRate: number,
  source: AudioSource,
  nowMs: number,
): AudioChunk {
  const durationMs = (frame.length / sampleRate) * 1000;
  return {
    source,
    pcm16: floatToPcm16(downsampleTo16k(frame, sampleRate)),
    capturedAtMs: nowMs - durationMs,
    durationMs,
  };
}
