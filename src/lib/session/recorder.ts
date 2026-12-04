import { nanoid } from "nanoid";
import { startCapture, type CaptureOptions, type CaptureSession } from "@/lib/audio/capture";
import { startReplay, type ReplayOptions, type ReplaySession } from "@/lib/audio/replay";
import { assertBrowserSupport } from "@/lib/browser-support";
import { AppError, isAppError, type AppErrorCode } from "@/lib/errors";
import { createSttProvider } from "@/lib/stt/provider";
import { TranscriptEngine } from "@/lib/transcript/engine";
import type { LagStats } from "@/lib/transcript/lag";
import { attachPersistence, openPersistence, type Persistence, type SessionRow } from "@/lib/transcript/persist";
import type {
  AudioChunk,
  AudioSource,
  Highlight,
  MeetingStatus,
  SpeakerMap,
  SttProvider,
  SttStatus,
  TranscriptLine,
} from "@/types/shared";

// One recording, start to notes link (plan 5.11). Framework-free: the React hook only subscribes to snapshots.
//
//   start  -> support check, capture, engine, one resilient STT provider per source, persistence
//   stop   -> stop capture (flushes the last audio), finish every provider, make open lines final, save the transcript
//             (POST /api/meetings), ask for notes (POST .../summarize), show the link
// Errors before recording starts abort `start` and leave nothing running. Errors during recording become banners and
// never stop the recording or lose the transcript.

export type RecorderState =
  | "idle"
  | "starting"
  | "recording"
  | "finishing"
  | "saving"
  | "summarizing"
  | "done"
  | "failed"; // start() failed: see `errors`
export type ConnectionState = "idle" | "connecting" | "live" | "reconnecting" | "unavailable";
export type RecordingMode = "live" | "replay";

export interface NotesLink {
  id: string;
  url: string;
  /** "pending" until the summarize call answers. */
  status: MeetingStatus;
  /** Stop pressed to notes ready, in ms. Null until known. */
  stopToNotesMs: number | null;
}

export interface RecorderSnapshot {
  state: RecorderState;
  mode: RecordingMode;
  sessionId: string | null;
  sources: AudioSource[];
  /** performance.now() when the recording started, for the elapsed clock. */
  startedAtPerf: number | null;
  lines: TranscriptLine[];
  speakers: SpeakerMap;
  highlights: Highlight[];
  connection: ConnectionState;
  /** Banners, newest last, at most one per error code. */
  errors: AppError[];
  link: NotesLink | null;
  /** The stage a failed Stop can be retried from. */
  retryStage: "save" | "summarize" | null;
  lag: LagStats;
  replayEnded: boolean;
}

export interface RecorderDeps {
  assertSupport(opts: { needsTab: boolean }): void;
  startCapture(options: CaptureOptions): Promise<CaptureSession>;
  startReplay(options: ReplayOptions): Promise<ReplaySession>;
  createProvider(): SttProvider;
  /** null = IndexedDB is unavailable (private mode): the recording still works, just without the crash safety net. */
  openPersistence(): Promise<Persistence | null>;
  fetch: typeof fetch;
  now(): number;
  epochNow(): number;
  newSessionId(): string;
  newHighlightId(): string;
  /** How long Stop waits for each STT connection to say `finished`. */
  finishTimeoutMs: number;
  /** Throttle for transcript change events (default: animation frame). */
  schedule?: (fn: () => void) => void;
  log?: (message: string) => void;
}

export function defaultRecorderDeps(): RecorderDeps {
  return {
    assertSupport: assertBrowserSupport,
    startCapture,
    startReplay,
    createProvider: () => createSttProvider(),
    openPersistence: () => openPersistence().catch(() => null),
    fetch: (...a) => fetch(...a),
    now: () => performance.now(),
    epochNow: () => Date.now(),
    newSessionId: () => nanoid(),
    newHighlightId: () => nanoid(10),
    // A server that is behind (slow CPU) still owes the last segments when Stop is pressed; giving up early loses
    // the end of the recording. A fast server answers `finish` at once, so a long limit costs nothing there.
    finishTimeoutMs: 10_000,
  };
}

export interface StartOptions {
  /** Sources to record, or "replay" to play the sample file as the microphone. */
  sources: AudioSource[] | "replay";
  language: string | null;
}

const EMPTY_LAG: LagStats = { count: 0, medianMs: 0, p95Ms: 0 };
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class RecordingSession {
  private readonly deps: RecorderDeps;
  private listeners = new Set<() => void>();
  private snap: RecorderSnapshot;

  private state: RecorderState = "idle";
  private mode: RecordingMode = "live";
  private sessionId: string | null = null;
  private sources: AudioSource[] = [];
  private startedAtPerf: number | null = null;
  private highlights: Highlight[] = [];
  private errors: AppError[] = [];
  private link: NotesLink | null = null;
  private retryStage: "save" | "summarize" | null = null;
  private replayEnded = false;
  private sourceStatus = new Map<AudioSource, SttStatus>();

  private engine: TranscriptEngine | null = null;
  private persistence: Persistence | null = null;
  private detachPersistence: (() => Promise<void>) | null = null;
  private capture: CaptureSession | null = null;
  private replay: ReplaySession | null = null;
  private providers = new Map<AudioSource, SttProvider>();
  private liveSources = new Set<AudioSource>();
  private pending = new Map<AudioSource, AudioChunk[]>();
  private seenFirstChunk = new Set<AudioSource>();
  private stopRequestedAt = 0;
  private durationMs = 0;
  private offEngine: Array<() => void> = [];

  constructor(deps: Partial<RecorderDeps> = {}) {
    this.deps = { ...defaultRecorderDeps(), ...deps };
    this.snap = this.build();
  }

  // ---- subscription (useSyncExternalStore) ------------------------------------------------------------------------

  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };

  getSnapshot = (): RecorderSnapshot => this.snap;

  private notify(): void {
    this.snap = this.build();
    for (const cb of this.listeners) cb();
  }

  private build(): RecorderSnapshot {
    const e = this.engine;
    return {
      state: this.state,
      mode: this.mode,
      sessionId: this.sessionId,
      sources: this.sources,
      startedAtPerf: this.startedAtPerf,
      lines: e ? e.getLines() : [],
      speakers: e ? e.getSpeakers() : {},
      highlights: this.highlights,
      connection: this.connectionState(),
      errors: this.errors,
      link: this.link,
      retryStage: this.retryStage,
      lag: e ? e.lagStats() : EMPTY_LAG,
      replayEnded: this.replayEnded,
    };
  }

  private connectionState(): ConnectionState {
    if (this.state !== "starting" && this.state !== "recording") return "idle";
    const statuses = [...this.sourceStatus.values()];
    if (this.errors.some((e) => e.code === "STT_GAVE_UP")) return "unavailable";
    if (statuses.includes("reconnecting")) return "reconnecting";
    if (statuses.length > 0 && statuses.every((s) => s === "open")) return "live";
    return "connecting";
  }

  // ---- errors -----------------------------------------------------------------------------------------------------

  private raise(error: AppError): void {
    this.errors = [...this.errors.filter((e) => e.code !== error.code), error];
    this.notify();
  }

  private clear(...codes: AppErrorCode[]): void {
    if (!this.errors.some((e) => codes.includes(e.code))) return;
    this.errors = this.errors.filter((e) => !codes.includes(e.code));
    this.notify();
  }

  dismissError(code: AppErrorCode): void {
    this.clear(code);
  }

  // ---- start ------------------------------------------------------------------------------------------------------

  /** Resolves when recording has started or failed; check `state` ("recording" or "failed", with `errors`). */
  async start(options: StartOptions): Promise<void> {
    if (this.state !== "idle" && this.state !== "failed" && this.state !== "done") return;
    this.reset();
    this.state = "starting";
    this.mode = options.sources === "replay" ? "replay" : "live";
    this.sources = options.sources === "replay" ? ["mic"] : [...new Set(options.sources)];
    this.sessionId = this.deps.newSessionId();
    this.notify();

    try {
      this.deps.assertSupport({ needsTab: this.sources.includes("tab") });

      // 1. Capture first (tab first inside startCapture): the picker and permission prompts come before any network.
      const onChunk = (c: AudioChunk) => this.onChunk(c);
      const onCaptureError = (e: AppError) => this.raise(e); // recording continues; the banner explains
      if (this.mode === "replay") {
        this.replay = await this.deps.startReplay({
          onChunk,
          onEnded: () => {
            this.replayEnded = true;
            this.notify();
          },
        });
      } else {
        this.capture = await this.deps.startCapture({ sources: this.sources, onChunk, onError: onCaptureError });
      }

      // 2. The recording clock starts now: time spent at a picker does not count.
      this.startedAtPerf = this.deps.now();
      const engine = new TranscriptEngine({
        sources: this.sources,
        recordingStartPerf: this.startedAtPerf,
        now: this.deps.now,
        schedule: this.deps.schedule,
        log: this.deps.log,
      });
      this.engine = engine;
      this.offEngine.push(engine.onChange(() => this.notify()));

      // 3. Crash safety net (optional).
      this.persistence = await this.deps.openPersistence();
      if (this.persistence) {
        await this.persistence.startSession({
          id: this.sessionId,
          startedAt: this.deps.epochNow(),
          sources: this.sources,
        });
        this.detachPersistence = attachPersistence(engine, this.persistence, this.sessionId, () =>
          this.raise(new AppError("SAVE_FAILED")),
        );
      }

      // 4. One resilient STT connection per source. Any failure here aborts the start.
      await Promise.all(this.sources.map((s) => this.connectSource(s, options.language)));
    } catch (e) {
      await this.abortStart(isAppError(e) ? e : new AppError("STT_UNAVAILABLE", { cause: e }));
      return;
    }

    this.state = "recording";
    this.notify();
  }

  private async connectSource(source: AudioSource, language: string | null): Promise<void> {
    const provider = this.deps.createProvider();
    this.providers.set(source, provider);
    this.sourceStatus.set(source, "connecting");
    provider.onResult((r) => this.engine?.handleResult(r));
    provider.onStatus((s) => {
      this.sourceStatus.set(source, s);
      if (s === "open") this.clear("STT_CONNECTION_LOST");
      this.notify();
    });
    provider.onError((e) => {
      if (e.code === "STT_CONNECTION_LOST" || e.code === "STT_GAVE_UP") this.raise(e);
    });
    await provider.connect({
      sessionId: this.sessionId as string,
      source,
      language,
      diarize: this.sources.length === 1, // speakers are only told apart when there is a single source
      resume: false,
    });
    // Everything captured while connecting goes out first, in order.
    for (const chunk of this.pending.get(source) ?? []) provider.sendAudio(chunk);
    this.pending.delete(source);
    this.liveSources.add(source);
  }

  private onChunk(c: AudioChunk): void {
    if (this.engine && this.startedAtPerf !== null && !this.seenFirstChunk.has(c.source)) {
      this.seenFirstChunk.add(c.source);
      this.engine.setStreamStart(c.source, Math.max(c.capturedAtMs, this.startedAtPerf));
    }
    const provider = this.providers.get(c.source);
    if (provider && this.liveSources.has(c.source)) {
      provider.sendAudio(c);
    } else if (this.state === "starting" || this.state === "recording") {
      const q = this.pending.get(c.source) ?? [];
      q.push(c);
      this.pending.set(c.source, q);
    }
  }

  private async abortStart(error: AppError): Promise<void> {
    await this.capture?.stop().catch(() => {});
    await this.replay?.stop().catch(() => {});
    this.providers.forEach((p) => p.close());
    await this.detachPersistence?.().catch(() => {});
    if (this.persistence && this.sessionId) await this.persistence.discard(this.sessionId).catch(() => {});
    this.persistence?.close();
    this.capture = null;
    this.replay = null;
    this.providers.clear();
    this.offEngine.forEach((off) => off());
    this.offEngine = [];
    this.engine = null;
    this.startedAtPerf = null;
    this.errors = [error];
    this.state = "failed";
    this.notify();
  }

  private reset(): void {
    this.offEngine.forEach((off) => off());
    this.offEngine = [];
    this.engine = null;
    this.persistence = null;
    this.detachPersistence = null;
    this.capture = null;
    this.replay = null;
    this.providers.clear();
    this.liveSources.clear();
    this.pending.clear();
    this.seenFirstChunk.clear();
    this.sourceStatus.clear();
    this.highlights = [];
    this.errors = [];
    this.link = null;
    this.retryStage = null;
    this.replayEnded = false;
    this.startedAtPerf = null;
    this.durationMs = 0;
  }

  // ---- while recording --------------------------------------------------------------------------------------------

  highlight(label?: string): void {
    if (this.state !== "recording" || this.startedAtPerf === null) return;
    const h: Highlight = {
      id: this.deps.newHighlightId(),
      timestampMs: Math.round(this.deps.now() - this.startedAtPerf),
      ...(label ? { label } : {}),
    };
    this.highlights = [...this.highlights, h];
    if (this.persistence && this.sessionId) {
      this.persistence.addHighlight(this.sessionId, h).catch(() => this.raise(new AppError("SAVE_FAILED")));
    }
    this.notify();
  }

  async addAiHighlights(items: readonly Highlight[]): Promise<void> {
    if (this.state !== "recording" || !this.engine) return;
    const lines = this.engine.getFinalLines();
    const added = [...new Map(items.map((item) => [item.id, item])).values()].filter((item) =>
      item.id.startsWith("ai-") &&
      !this.highlights.some((h) => h.id === item.id) &&
      lines.some((line) => line.startMs === item.timestampMs),
    );
    const persistence = this.persistence;
    const sessionId = this.sessionId;
    if (persistence && sessionId) {
      try {
        await Promise.all(added.map((item) => persistence.addHighlight(sessionId, item)));
      } catch {
        const error = new AppError("SAVE_FAILED");
        this.raise(error);
        throw error;
      }
    }
    if (this.state !== "recording") return;
    this.highlights = [...new Map([...this.highlights, ...added].map((item) => [item.id, item])).values()]
      .sort((a, b) => a.timestampMs - b.timestampMs);
    this.notify();
  }

  rename(key: string, name: string): void {
    this.engine?.rename(key, name);
    this.notify();
  }

  // ---- stop -------------------------------------------------------------------------------------------------------

  async stop(): Promise<void> {
    if (this.state !== "recording" || !this.engine || this.startedAtPerf === null) return;
    const engine = this.engine;
    this.stopRequestedAt = this.deps.now();
    this.state = "finishing";
    this.notify();

    // Capture first: stopping it flushes the last partial chunk, which must reach the providers before they finish.
    await this.capture?.stop().catch(() => {});
    await this.replay?.stop().catch(() => {});
    await Promise.all(
      [...this.providers.values()].map((p) =>
        Promise.race([p.finish().catch(() => {}), sleep(this.deps.finishTimeoutMs)]),
      ),
    );
    this.providers.forEach((p) => p.close());

    engine.finalizeOpenLines();
    await this.detachPersistence?.().catch(() => {});
    this.durationMs = Math.max(0, Math.round(this.deps.now() - this.startedAtPerf));
    if (this.persistence && this.sessionId) {
      await this.persistence.setStatus(this.sessionId, "stopped", { durationMs: this.durationMs }).catch(() => {});
    }
    await this.save();
  }

  /** Try the failed part of Stop again (saving the transcript, or asking for notes). */
  async retry(): Promise<void> {
    if (this.retryStage === "save") await this.save();
    else if (this.retryStage === "summarize") await this.summarize();
  }

  // ---- resume a saved session ---------------------------------------------------------------------------------------

  /** Turn a session saved by an earlier visit into notes. Only valid from idle/failed/done. */
  async resumeSaved(row: SessionRow): Promise<void> {
    if (this.state !== "idle" && this.state !== "failed" && this.state !== "done") return;
    this.reset();
    this.sessionId = row.id;
    this.sources = row.sources;
    this.mode = "live";
    this.persistence = await this.deps.openPersistence();
    const lines = (await this.persistence?.getLines(row.id)) ?? [];
    const engine = new TranscriptEngine({
      sources: row.sources,
      recordingStartPerf: 0,
      now: this.deps.now,
      schedule: this.deps.schedule,
      log: this.deps.log,
    });
    engine.load(lines, row.speakers);
    this.engine = engine;
    this.offEngine.push(engine.onChange(() => this.notify()));
    this.highlights = row.highlights;
    this.durationMs = row.durationMs ?? Math.max(0, ...lines.map((l) => l.endMs));
    this.stopRequestedAt = this.deps.now();
    this.state = "saving";
    this.notify();
    await this.save();
  }

  /** Throw away a saved session (the resume dialog's Discard). */
  async discardSaved(sessionId: string): Promise<void> {
    const p = this.persistence ?? (await this.deps.openPersistence());
    await p?.discard(sessionId).catch(() => {});
    if (p && p !== this.persistence) p.close();
  }

  // ---- saving and notes -------------------------------------------------------------------------------------------

  private async post<T>(url: string, body?: unknown): Promise<T> {
    const res = await this.deps.fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  }

  private async save(): Promise<void> {
    const engine = this.engine;
    if (!engine) return;
    this.state = "saving";
    this.retryStage = null;
    this.clear("SAVE_FAILED");
    this.notify();
    try {
      const created = await this.post<{ id: string; url: string }>("/api/meetings", {
        durationMs: this.durationMs,
        transcript: engine.getFinalLines(),
        speakers: engine.getSpeakers(),
        highlights: this.highlights,
      });
      this.link = { id: created.id, url: created.url, status: "pending", stopToNotesMs: null };
    } catch (e) {
      // The transcript is still in memory and in IndexedDB; the user can press Try again.
      this.retryStage = "save";
      this.errors = [...this.errors.filter((x) => x.code !== "SAVE_FAILED"), new AppError("SAVE_FAILED", { cause: e })];
      this.state = "done";
      this.notify();
      return;
    }
    await this.summarize();
  }

  private async summarize(): Promise<void> {
    if (!this.link) return;
    this.state = "summarizing";
    this.retryStage = null;
    this.clear("NOTES_FAILED");
    this.notify();
    try {
      const out = await this.post<{ status: MeetingStatus }>(`/api/meetings/${this.link.id}/summarize`);
      this.link = { ...this.link, status: out.status, stopToNotesMs: Math.round(this.deps.now() - this.stopRequestedAt) };
    } catch (e) {
      // The link works anyway (the notes page says notes are still pending); offer another try.
      this.retryStage = "summarize";
      this.errors = [...this.errors.filter((x) => x.code !== "NOTES_FAILED"), new AppError("NOTES_FAILED", { cause: e })];
      this.state = "done";
      this.notify();
      return;
    }
    if (this.persistence && this.sessionId) {
      await this.persistence.setStatus(this.sessionId, "submitted", { meetingId: this.link.id }).catch(() => {});
    }
    this.state = "done";
    this.notify();
  }
}
