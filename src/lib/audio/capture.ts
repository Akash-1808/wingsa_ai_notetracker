import { AppError } from "@/lib/errors";
import type { AudioChunk, AudioSource } from "@/types/shared";
import { frameToChunk } from "./chunk";
import { MIC_CONSTRAINTS, tabDisplayOptions } from "./constraints";
import { openStreamTap, type FrameHandler, type Tap } from "./webaudio";

/** Everything the browser provides, injectable so the error handling is unit tested without a browser. */
export interface CaptureDeps {
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>;
  getDisplayMedia(options: DisplayMediaStreamOptions): Promise<MediaStream>;
  openTap(stream: MediaStream, onFrame: FrameHandler): Promise<Tap>;
  onDeviceChange(cb: () => void): () => void;
  now(): number;
}

export interface CaptureDebugInfo {
  source: AudioSource;
  contextRate: number;
  frameSamples: number;
  frameMs: number;
}

export interface CaptureOptions {
  sources: AudioSource[];
  onChunk(chunk: AudioChunk): void;
  /** Problems after start (sharing stopped, device unplugged). The session stays usable; the caller decides what to do. */
  onError(error: AppError): void;
  onDebug?(info: CaptureDebugInfo): void;
}

export interface CaptureSession {
  /** Flushes the last partial chunk (still delivered to onChunk), releases the devices. Idempotent. */
  stop(): Promise<void>;
}

/** How long after a mic track ends we wait for a `devicechange` event to tell "unplugged" from "sharing revoked". */
const DEVICE_CHANGE_WINDOW_MS = 2000;
const ENDED_SETTLE_MS = 300;

export function browserCaptureDeps(): CaptureDeps {
  return {
    getUserMedia: (c) => navigator.mediaDevices.getUserMedia(c),
    getDisplayMedia: (o) => navigator.mediaDevices.getDisplayMedia(o),
    openTap: openStreamTap,
    onDeviceChange(cb) {
      navigator.mediaDevices.addEventListener("devicechange", cb);
      return () => navigator.mediaDevices.removeEventListener("devicechange", cb);
    },
    now: () => performance.now(),
  };
}

function errorName(e: unknown): string {
  return typeof e === "object" && e !== null && "name" in e ? String((e as { name: unknown }).name) : "";
}

function mapMediaError(e: unknown, kind: AudioSource): AppError {
  if (e instanceof AppError) return e;
  const name = errorName(e);
  if (kind === "mic") {
    if (name === "NotAllowedError" || name === "SecurityError") {
      return new AppError("MIC_PERMISSION_DENIED", { cause: e });
    }
    return new AppError("MIC_NOT_FOUND", { cause: e }); // NotFoundError, NotReadableError (device busy), Overconstrained...
  }
  // The tab picker being cancelled shows up as NotAllowedError (Chrome) or AbortError.
  return new AppError("TAB_PERMISSION_DENIED", { cause: e });
}

async function acquireMic(deps: CaptureDeps): Promise<MediaStream> {
  try {
    return await deps.getUserMedia({ audio: MIC_CONSTRAINTS });
  } catch (e) {
    throw mapMediaError(e, "mic");
  }
}

async function acquireTab(deps: CaptureDeps): Promise<MediaStream> {
  let stream: MediaStream;
  try {
    stream = await deps.getDisplayMedia(tabDisplayOptions());
  } catch (e) {
    throw mapMediaError(e, "tab");
  }
  if (stream.getAudioTracks().length === 0) {
    // The user picked a tab but left "Share tab audio" unticked (or picked a window/screen that has no audio).
    stream.getTracks().forEach((t) => t.stop());
    throw new AppError("TAB_AUDIO_NOT_SHARED");
  }
  stream.getVideoTracks().forEach((t) => t.stop()); // we never use the video
  return stream;
}

/**
 * Starts capturing the given sources (tab first, so its picker shows before the microphone prompt).
 * Rejects with an AppError and leaves nothing running if any source fails.
 */
export async function startCapture(options: CaptureOptions, deps: CaptureDeps = browserCaptureDeps()): Promise<CaptureSession> {
  const sources = [...new Set(options.sources)].sort((a, b) => (a === b ? 0 : a === "tab" ? -1 : 1));
  if (sources.length === 0) throw new RangeError("startCapture needs at least one source");

  const opened: { source: AudioSource; stream: MediaStream; tap?: Tap }[] = [];
  let stopping = false;
  let lastDeviceChange = -Infinity;
  const unsubscribeDeviceChange = deps.onDeviceChange(() => {
    lastDeviceChange = deps.now();
  });
  const timers = new Set<ReturnType<typeof setTimeout>>();

  const releaseAll = async () => {
    await Promise.all(opened.map((o) => o.tap?.close().catch(() => {})));
    opened.forEach((o) => o.stream.getTracks().forEach((t) => t.stop()));
    unsubscribeDeviceChange();
    timers.forEach(clearTimeout);
    timers.clear();
  };

  const watchEnd = (source: AudioSource, stream: MediaStream) => {
    let reported = false;
    stream.getAudioTracks().forEach((track) =>
      track.addEventListener("ended", () => {
        if (stopping || reported) return;
        reported = true;
        const timer = setTimeout(() => {
          timers.delete(timer);
          if (stopping) return;
          const unplugged = source === "mic" && deps.now() - lastDeviceChange < DEVICE_CHANGE_WINDOW_MS;
          options.onError(new AppError(unplugged ? "DEVICE_CHANGED" : "CAPTURE_ENDED"));
        }, ENDED_SETTLE_MS); // `devicechange` usually arrives just after the track ends
        timers.add(timer);
      }),
    );
  };

  try {
    for (const source of sources) {
      const stream = source === "tab" ? await acquireTab(deps) : await acquireMic(deps);
      const entry: (typeof opened)[number] = { source, stream };
      opened.push(entry);
      watchEnd(source, stream);
      try {
        entry.tap = await deps.openTap(stream, (frame, contextRate) => {
          if (options.onDebug) {
            options.onDebug({ source, contextRate, frameSamples: frame.length, frameMs: (frame.length / contextRate) * 1000 });
          }
          options.onChunk(frameToChunk(frame, contextRate, source, deps.now()));
        });
      } catch (e) {
        // AudioWorklet missing or its module failed to load: this browser cannot run the capture pipeline.
        throw new AppError("UNSUPPORTED_BROWSER", { cause: e });
      }
    }
  } catch (e) {
    stopping = true;
    await releaseAll();
    throw e instanceof AppError ? e : mapMediaError(e, sources[0]);
  }

  let stopped: Promise<void> | undefined;
  return {
    stop() {
      stopped ??= (async () => {
        stopping = true; // ignore track-ended noise that our own cleanup causes
        await releaseAll();
      })();
      return stopped;
    },
  };
}
