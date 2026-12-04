// The only module that touches the Web Audio graph. Browser-only; verified by the dev probe page and the Playwright
// probe script (scripts/probe-audio.mjs), not by unit tests. Everything with logic lives in chunk.ts / capture.ts.

export const WORKLET_URL = "/worklets/capture-processor.js";
const WORKLET_NAME = "capture-processor";

export type FrameHandler = (frame: Float32Array, sampleRate: number) => void;

export interface Tap {
  /** Flushes the last partial frame to the handler, then disconnects and closes the context. Safe to await twice. */
  close(): Promise<void>;
}

export interface ReplayTap extends Tap {
  durationSec: number;
}

/** A context that tries to run at 16 kHz (no resampling needed) and has the capture worklet loaded. */
async function createCaptureContext(): Promise<AudioContext> {
  let ctx: AudioContext;
  try {
    ctx = new AudioContext({ sampleRate: 16000, latencyHint: "interactive" });
  } catch {
    ctx = new AudioContext(); // some browsers reject 16 kHz: frames then arrive at the device rate and we downsample
  }
  try {
    await ctx.audioWorklet.addModule(WORKLET_URL);
  } catch (e) {
    await ctx.close().catch(() => {});
    throw e;
  }
  return ctx;
}

/** source -> capture worklet -> muted gain -> destination. The muted tail keeps the graph pulled without playing anything. */
function attachTap(ctx: AudioContext, source: AudioNode, onFrame: FrameHandler): Tap {
  const node = new AudioWorkletNode(ctx, WORKLET_NAME, {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    channelCount: 1,
    channelCountMode: "explicit",
    outputChannelCount: [1],
  });
  const mute = ctx.createGain();
  mute.gain.value = 0;

  let onFlushed: (() => void) | null = null;
  node.port.onmessage = (ev: MessageEvent<Float32Array | "flushed">) => {
    if (ev.data === "flushed") {
      onFlushed?.();
      onFlushed = null;
    } else {
      onFrame(ev.data, ctx.sampleRate);
    }
  };

  source.connect(node);
  node.connect(mute);
  mute.connect(ctx.destination);

  let closing: Promise<void> | undefined;
  return {
    close() {
      closing ??= (async () => {
        if (ctx.state !== "closed") {
          // Ask the worklet for its buffered tail; without this the last <=200 ms of speech would be lost on Stop.
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, 300);
            onFlushed = () => {
              clearTimeout(timer);
              resolve();
            };
            node.port.postMessage("flush");
          });
        }
        node.port.onmessage = null;
        try {
          source.disconnect();
          node.disconnect();
          mute.disconnect();
        } catch {
          /* already disconnected */
        }
        await ctx.close().catch(() => {});
      })();
      return closing;
    },
  };
}

export async function openStreamTap(stream: MediaStream, onFrame: FrameHandler): Promise<Tap> {
  const ctx = await createCaptureContext();
  if (ctx.state === "suspended") await ctx.resume().catch(() => {});
  return attachTap(ctx, ctx.createMediaStreamSource(stream), onFrame);
}

/** Decodes `url` and plays it through the same tap as live audio, at real-time pace (it is an audio graph). */
export async function openReplayTap(
  url: string,
  playOut: boolean,
  onFrame: FrameHandler,
  onEnded: () => void,
): Promise<ReplayTap> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} loading ${url}`);
  const data = await res.arrayBuffer();

  const ctx = await createCaptureContext();
  let tap: Tap;
  try {
    const buffer = await ctx.decodeAudioData(data); // resampled to the context rate for us
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    tap = attachTap(ctx, src, onFrame);
    if (playOut) src.connect(ctx.destination);
    let ended = false;
    src.onended = () => {
      if (ended) return;
      ended = true;
      // flush the tail so the end of the file is not cut, then tell the caller
      void tap.close().then(onEnded);
    };
    if (ctx.state === "suspended") await ctx.resume().catch(() => {});
    src.start();
    return {
      durationSec: buffer.duration,
      close: async () => {
        ended = true; // a manual stop must not also fire onEnded
        try {
          src.stop();
        } catch {
          /* not started or already stopped */
        }
        await tap.close();
      },
    };
  } catch (e) {
    await ctx.close().catch(() => {});
    throw e;
  }
}
