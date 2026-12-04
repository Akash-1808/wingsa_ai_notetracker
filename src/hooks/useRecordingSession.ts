"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { RecordingSession, type RecorderSnapshot, type StartOptions } from "@/lib/session/recorder";
import { openPersistence, type SessionRow } from "@/lib/transcript/persist";
import type { AppErrorCode } from "@/lib/errors";
import { startLiveHighlights, type LiveHighlightsState } from "@/lib/notes/live-highlights-client";

export interface RecordingApi {
  snapshot: RecorderSnapshot;
  /** Milliseconds since the recording started (0 when not recording). */
  elapsedMs: number;
  /** An unfinished session from an earlier visit, once the check has run. */
  saved: SessionRow | null;
  /** True once we know whether there is a saved session (so the page can wait before auto-starting). */
  savedChecked: boolean;
  liveHighlights: LiveHighlightsState;
  start(options: StartOptions): Promise<void>;
  stop(): Promise<void>;
  highlight(label?: string): void;
  rename(key: string, name: string): void;
  retry(): Promise<void>;
  dismissError(code: AppErrorCode): void;
  resumeSaved(): Promise<void>;
  discardSaved(): Promise<void>;
}

/** React binding for one RecordingSession: all the logic lives in lib/session/recorder.ts. */
export function useRecordingSession(): RecordingApi {
  const [recorder] = useState(() => new RecordingSession());
  const snapshot = useSyncExternalStore(recorder.subscribe, recorder.getSnapshot, recorder.getSnapshot);

  const [saved, setSaved] = useState<SessionRow | null>(null);
  const [savedChecked, setSavedChecked] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [liveHighlights, setLiveHighlights] = useState<LiveHighlightsState>("waiting");

  // Look for a session an earlier visit left unfinished (crash, closed tab, failed upload).
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const p = await openPersistence();
        const row = await p.findUnfinished();
        p.close();
        if (alive) setSaved(row);
      } catch {
        /* IndexedDB unavailable: nothing to resume */
      } finally {
        if (alive) setSavedChecked(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  // Elapsed clock.
  const recording = snapshot.state === "recording";
  useEffect(() => {
    if (!recording) return;
    return startLiveHighlights({
      getLines: () => recorder.getSnapshot().lines,
      onHighlights: (items) => recorder.addAiHighlights(items),
      onState: setLiveHighlights,
      fetch: (...args) => fetch(...args),
    });
  }, [recording, recorder]);
  const startedAtPerf = snapshot.startedAtPerf;
  useEffect(() => {
    if (!recording || startedAtPerf === null) return;
    const update = () => setElapsed(Math.max(0, performance.now() - startedAtPerf));
    const id = setInterval(update, 250);
    return () => clearInterval(id);
  }, [recording, startedAtPerf]);
  const elapsedMs = recording ? elapsed : 0;

  // Closing the tab mid-recording: warn (the saved transcript survives either way).
  useEffect(() => {
    if (!recording) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [recording]);

  const resumeSaved = useCallback(async () => {
    if (!saved) return;
    const row = saved;
    setSaved(null);
    await recorder.resumeSaved(row);
  }, [recorder, saved]);

  const discardSaved = useCallback(async () => {
    if (!saved) return;
    const id = saved.id;
    setSaved(null);
    await recorder.discardSaved(id);
  }, [recorder, saved]);

  return {
    snapshot,
    elapsedMs,
    saved,
    savedChecked,
    liveHighlights,
    start: (o) => recorder.start(o),
    stop: () => recorder.stop(),
    highlight: (l) => recorder.highlight(l),
    rename: (k, n) => recorder.rename(k, n),
    retry: () => recorder.retry(),
    dismissError: (c) => recorder.dismissError(c),
    resumeSaved,
    discardSaved,
  };
}
