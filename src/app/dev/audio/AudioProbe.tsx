"use client";

import { useEffect, useRef, useState } from "react";
import { startCapture, type CaptureSession } from "@/lib/audio/capture";
import { startReplay, type ReplaySession } from "@/lib/audio/replay";
import { USER_MESSAGES, type AppError } from "@/lib/errors";
import type { AudioChunk, AudioSource } from "@/types/shared";

interface SourceStats {
  chunks: number;
  samples: number; // 16 kHz samples delivered
  lastSamples: number;
  lastDurationMs: number;
  peak: number; // 0..1, over the last chunk
  lastCapturedAtMs: number;
  gapCount: number;
  gapSumMs: number;
  gapMaxMs: number;
  contextRate?: number;
  frameSamples?: number;
  frameMs?: number;
}

interface Snapshot {
  state: "idle" | "starting" | "running" | "ended";
  mode: string;
  sources: Partial<Record<AudioSource, SourceStats>>;
  errors: { code: string; title: string }[];
}

const empty = (): Snapshot => ({ state: "idle", mode: "", sources: {}, errors: [] });

declare global {
  interface Window {
    /** Read by scripts/probe-audio.mjs. */
    __audioProbe?: Snapshot;
  }
}

export default function AudioProbe() {
  const live = useRef<Snapshot>(empty());
  const capture = useRef<CaptureSession | null>(null);
  const replay = useRef<ReplaySession | null>(null);
  const [snap, setSnap] = useState<Snapshot>(empty());

  useEffect(() => {
    const id = setInterval(() => {
      const copy = structuredClone(live.current);
      window.__audioProbe = copy;
      setSnap(copy);
    }, 250);
    return () => clearInterval(id);
  }, []);

  const onChunk = (c: AudioChunk) => {
    const s = (live.current.sources[c.source] ??= {
      chunks: 0, samples: 0, lastSamples: 0, lastDurationMs: 0, peak: 0, lastCapturedAtMs: NaN, gapCount: 0, gapSumMs: 0, gapMaxMs: 0,
    });
    if (!Number.isNaN(s.lastCapturedAtMs)) {
      const gap = c.capturedAtMs - s.lastCapturedAtMs;
      s.gapCount++;
      s.gapSumMs += gap;
      s.gapMaxMs = Math.max(s.gapMaxMs, gap);
    }
    let peak = 0;
    for (let i = 0; i < c.pcm16.length; i++) peak = Math.max(peak, Math.abs(c.pcm16[i]));
    s.chunks++;
    s.samples += c.pcm16.length;
    s.lastSamples = c.pcm16.length;
    s.lastDurationMs = c.durationMs;
    s.peak = peak / 32768;
    s.lastCapturedAtMs = c.capturedAtMs;
  };
  const onError = (e: AppError) => {
    live.current.errors.push({ code: e.code, title: USER_MESSAGES[e.code].title });
  };

  async function stop() {
    await capture.current?.stop();
    await replay.current?.stop();
    capture.current = null;
    replay.current = null;
    live.current.state = "ended";
  }

  async function start(mode: "mic" | "tab" | "both" | "replay") {
    await stop();
    live.current = { ...empty(), state: "starting", mode };
    try {
      if (mode === "replay") {
        replay.current = await startReplay({
          playOut: false, // this is a probe: no need to blast the sample at the room
          onChunk,
          onEnded: () => {
            live.current.state = "ended";
          },
        });
      } else {
        const sources: AudioSource[] = mode === "both" ? ["tab", "mic"] : [mode];
        capture.current = await startCapture({
          sources,
          onChunk,
          onError,
          onDebug: (d) => {
            const s = (live.current.sources[d.source] ??= {
              chunks: 0, samples: 0, lastSamples: 0, lastDurationMs: 0, peak: 0, lastCapturedAtMs: NaN, gapCount: 0, gapSumMs: 0, gapMaxMs: 0,
            });
            s.contextRate = d.contextRate;
            s.frameSamples = d.frameSamples;
            s.frameMs = d.frameMs;
          },
        });
      }
      live.current.state = "running";
    } catch (e) {
      const code = (e as AppError).code;
      live.current.errors.push({ code: code ?? "UNKNOWN", title: code ? USER_MESSAGES[code].title : String(e) });
      live.current.state = "ended";
    }
  }

  return (
    <main className="mx-auto max-w-3xl space-y-6 p-6 font-mono text-sm">
      <h1 className="text-xl font-bold">Audio capture probe (dev only)</h1>

      <section className="rounded border p-3">
        <h2 className="font-semibold">Prediction (written before running)</h2>
        <p>
          Context rate 16000 Hz (48000 if the browser refuses 16 kHz). The worklet sees 128-sample blocks: 8 ms at
          16 kHz, 2.67 ms at 48 kHz. Frames are ~200 ms: 3200 samples at 16 kHz, 9600 at 48 kHz. Every chunk delivered to
          the app is 3200 samples (16 kHz), chunk spacing ~200 ms.
        </p>
      </section>

      <div className="flex flex-wrap gap-2">
        {(["mic", "tab", "both", "replay"] as const).map((m) => (
          <button key={m} data-testid={`start-${m}`} className="rounded border px-3 py-1" onClick={() => void start(m)}>
            {m === "both" ? "Mic + Tab" : m === "replay" ? "Replay sample" : m === "mic" ? "Mic" : "Tab"}
          </button>
        ))}
        <button data-testid="stop" className="rounded border px-3 py-1" onClick={() => void stop()}>
          Stop
        </button>
      </div>

      <p data-testid="state">
        state: {snap.state} {snap.mode && `(${snap.mode})`}
      </p>

      {(Object.entries(snap.sources) as [AudioSource, SourceStats][]).map(([source, s]) => (
        <section key={source} data-testid={`source-${source}`} className="rounded border p-3">
          <h2 className="font-semibold">{source}</h2>
          <table>
            <tbody>
              <tr><td className="pr-4">context sampleRate</td><td>{s.contextRate ?? "?"} Hz</td></tr>
              <tr><td className="pr-4">worklet frame</td><td>{s.frameSamples ?? "?"} samples = {s.frameMs?.toFixed(1) ?? "?"} ms</td></tr>
              <tr><td className="pr-4">chunks delivered</td><td>{s.chunks} ({s.samples} samples @16 kHz = {(s.samples / 16).toFixed(0)} ms)</td></tr>
              <tr><td className="pr-4">last chunk</td><td>{s.lastSamples} samples, {s.lastDurationMs.toFixed(1)} ms</td></tr>
              <tr><td className="pr-4">chunk spacing</td><td>avg {s.gapCount ? (s.gapSumMs / s.gapCount).toFixed(1) : "-"} ms, max {s.gapMaxMs.toFixed(1)} ms</td></tr>
              <tr><td className="pr-4">level</td><td><span className="inline-block h-2 bg-green-600" style={{ width: `${Math.round(s.peak * 200)}px` }} /> {s.peak.toFixed(2)}</td></tr>
            </tbody>
          </table>
        </section>
      ))}

      {snap.errors.length > 0 && (
        <section data-testid="errors" className="rounded border border-red-500 p-3">
          {snap.errors.map((e, i) => (
            <p key={i}>{e.code}: {e.title}</p>
          ))}
        </section>
      )}
    </main>
  );
}
