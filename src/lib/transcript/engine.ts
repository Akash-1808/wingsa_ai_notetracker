import { nanoid } from "nanoid";
import type { AudioSource, SpeakerMap, SttResult, TranscriptLine } from "@/types/shared";
import { LagTracker, type LagStats } from "./lag";
import { SpeakerRegistry } from "./speakers";

// Turns the stream of STT results into the transcript the user sees (plan 5.9).
//
// * A segment (source + segmentId) is one line: interims update it in place (grey), the final settles it (black),
//   an empty final removes it.
// * Two sources: the speaker is the source ("You" / "Remote"). One source: the diarization speaker, inheriting the
//   previous line's speaker while the server does not know yet.
// * Times are ms from the start of the recording, using each source's own stream start.
// * Lines are immutable objects, replaced on every change, so UI memoization works.

export interface EngineOptions {
  /** Sources being recorded. Two sources means the source itself is the speaker. */
  sources: AudioSource[];
  /** performance.now() when the recording started (time 0 of the transcript). */
  recordingStartPerf: number;
  now?: () => number;
  newId?: () => string;
  /** How `change` is throttled. Default: once per animation frame. */
  schedule?: (fn: () => void) => void;
  /** Receives the lag summary every 10 finals. */
  log?: (message: string) => void;
}

const defaultSchedule = (fn: () => void): void => {
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => fn());
  else setTimeout(fn, 16);
};

export class TranscriptEngine {
  readonly lag = new LagTracker();
  readonly speakers = new SpeakerRegistry();

  private readonly sources: AudioSource[];
  private readonly recordingStartPerf: number;
  private readonly now: () => number;
  private readonly newId: () => string;
  private readonly schedule: (fn: () => void) => void;
  private readonly log: (message: string) => void;

  private lines: TranscriptLine[] = []; // ordered by startMs, ties by arrival
  private snapshot: TranscriptLine[] = [];
  private dirty = false;
  private emitScheduled = false;
  private bySegment = new Map<string, string>(); // `${source}\0${segmentId}` -> line id
  private streamStartPerf = new Map<AudioSource, number>();
  private finalsSinceLog = 0;

  private changeCbs: Array<() => void> = [];
  private finalCbs: Array<(line: TranscriptLine) => void> = [];
  private speakerCbs: Array<() => void> = [];
  private removedCbs: Array<(lineId: string) => void> = [];

  constructor(opts: EngineOptions) {
    this.sources = opts.sources;
    this.recordingStartPerf = opts.recordingStartPerf;
    this.now = opts.now ?? (() => performance.now());
    this.newId = opts.newId ?? (() => nanoid(10));
    this.schedule = opts.schedule ?? defaultSchedule;
    this.log = opts.log ?? ((m) => console.debug(m));
  }

  // ---- input ------------------------------------------------------------------------------------------------------

  /** performance.now() at which a source's audio stream started (its first chunk's capture time). */
  setStreamStart(source: AudioSource, perfMs: number): void {
    this.streamStartPerf.set(source, perfMs);
  }

  handleResult(r: SttResult): void {
    const text = r.text.trim();
    const segKey = `${r.source}\u0000${r.segmentId}`;
    const lineId = this.bySegment.get(segKey);
    const idx = lineId === undefined ? -1 : this.lines.findLastIndex((l) => l.id === lineId);

    if (text === "") {
      // An empty final retracts the segment (hallucination, blip, or a dropped connection's open interim).
      if (r.isFinal && idx >= 0) this.removeAt(idx, segKey);
      return;
    }

    const streamStart = this.streamStartPerf.get(r.source) ?? this.recordingStartPerf;
    const offsetMs = streamStart - this.recordingStartPerf;
    const startMs = Math.round(offsetMs + r.startSec * 1000);
    const endMs = Math.round(offsetMs + r.endSec * 1000);
    const lagMs = Math.max(0, Math.round(this.now() - (streamStart + r.endSec * 1000)));

    let line: TranscriptLine;
    let newKey = false;
    if (idx < 0) {
      const key = this.resolveKey(r.source, r.isFinal ? r.speaker : null, this.insertionIndex(startMs));
      newKey = this.speakers.register(key);
      line = {
        id: this.newId(),
        source: r.source,
        speakerKey: key,
        speaker: this.speakers.nameFor(key),
        startMs,
        endMs,
        text,
        isFinal: r.isFinal,
        lagMs,
      };
      this.bySegment.set(segKey, line.id);
      this.lines.splice(this.insertionIndex(startMs), 0, line);
      if (!r.isFinal) {
        this.lag.record("firstInterim", lagMs);
      }
    } else {
      const old = this.lines[idx];
      const key = r.isFinal && r.speaker !== null ? `spk:${r.speaker}` : old.speakerKey;
      const useKey = this.sources.length > 1 ? old.source : key;
      newKey = this.speakers.register(useKey);
      line = {
        ...old,
        speakerKey: useKey,
        speaker: this.speakers.nameFor(useKey),
        startMs,
        endMs,
        text,
        isFinal: r.isFinal,
        lagMs: r.isFinal ? lagMs : old.lagMs,
      };
      if (startMs === old.startMs) {
        this.lines[idx] = line;
      } else {
        this.lines.splice(idx, 1);
        this.lines.splice(this.insertionIndex(startMs), 0, line);
      }
    }

    if (r.isFinal) {
      this.lag.record("final", lagMs);
      this.logLagEvery10();
    }
    this.touch();
    if (r.isFinal) for (const cb of this.finalCbs) cb(line);
    if (newKey) this.emitSpeakers();
  }

  /** At Stop: whatever is still grey becomes final (it is the best text we have). Empty ones disappear. */
  finalizeOpenLines(): void {
    let changed = false;
    this.lines = this.lines.map((l) => {
      if (l.isFinal) return l;
      changed = true;
      const done = { ...l, isFinal: true };
      for (const cb of this.finalCbs) cb(done);
      return done;
    });
    if (changed) this.touch();
  }

  /** Put back a saved transcript (resume after a crash). Lines are final; names come from the saved map. */
  load(lines: TranscriptLine[], saved: SpeakerMap): void {
    this.speakers.load(saved);
    this.lines = [...lines]
      .sort((a, b) => a.startMs - b.startMs)
      .map((l) => {
        this.speakers.register(l.speakerKey);
        return { ...l, isFinal: true, speaker: this.speakers.nameFor(l.speakerKey) };
      });
    this.bySegment.clear();
    this.touch();
    this.emitSpeakers();
  }

  // ---- speakers ---------------------------------------------------------------------------------------------------

  rename(key: string, name: string): void {
    if (!this.speakers.rename(key, name)) return;
    this.lines = this.lines.map((l) => (l.speakerKey === key ? { ...l, speaker: this.speakers.nameFor(key) } : l));
    this.touch();
    this.emitSpeakers();
  }

  /** Display names for every speaker key that has at least one line. */
  getSpeakers(): SpeakerMap {
    return this.speakers.map(new Set(this.lines.map((l) => l.speakerKey)));
  }

  // ---- output -----------------------------------------------------------------------------------------------------

  /** Every line, interim ones included, in time order. A new array only when something changed. */
  getLines(): TranscriptLine[] {
    if (this.dirty) {
      this.snapshot = this.lines.slice();
      this.dirty = false;
    }
    return this.snapshot;
  }

  /** Final lines only, for saving and for POST /api/meetings. */
  getFinalLines(): TranscriptLine[] {
    return this.lines.filter((l) => l.isFinal);
  }

  lagStats(kind: "firstInterim" | "final" = "firstInterim"): LagStats {
    return this.lag.stats(kind);
  }

  /** Throttled to one call per animation frame. Returns an unsubscribe function. */
  onChange(cb: () => void): () => void {
    return subscribe(this.changeCbs, cb);
  }
  /** Fires synchronously each time a line becomes final (including at finalizeOpenLines). */
  onFinal(cb: (line: TranscriptLine) => void): () => void {
    return subscribe(this.finalCbs, cb);
  }
  /** Fires when a speaker key appears or a name changes. */
  onSpeakers(cb: () => void): () => void {
    return subscribe(this.speakerCbs, cb);
  }
  /** Fires when a line is deleted by an empty final. */
  onRemoved(cb: (lineId: string) => void): () => void {
    return subscribe(this.removedCbs, cb);
  }

  // ---- internals --------------------------------------------------------------------------------------------------

  private resolveKey(source: AudioSource, speaker: number | null, insertAt: number): string {
    if (this.sources.length > 1) return source;
    if (speaker !== null) return `spk:${speaker}`;
    for (let i = insertAt - 1; i >= 0; i--) if (this.lines[i].source === source) return this.lines[i].speakerKey;
    return source;
  }

  /** Index after the last line that starts at or before `startMs` (scans from the end: new lines usually append). */
  private insertionIndex(startMs: number): number {
    let i = this.lines.length;
    while (i > 0 && this.lines[i - 1].startMs > startMs) i--;
    return i;
  }

  private removeAt(idx: number, segKey: string): void {
    const [gone] = this.lines.splice(idx, 1);
    this.bySegment.delete(segKey);
    this.touch();
    for (const cb of this.removedCbs) cb(gone.id);
  }

  private logLagEvery10(): void {
    this.finalsSinceLog += 1;
    if (this.finalsSinceLog < 10) return;
    this.finalsSinceLog = 0;
    const first = this.lag.stats("firstInterim");
    const fin = this.lag.stats("final");
    this.log(
      `[lag] first words: median ${first.medianMs} ms, p95 ${first.p95Ms} ms (${first.count}); ` +
        `finals: median ${fin.medianMs} ms, p95 ${fin.p95Ms} ms (${fin.count})`,
    );
  }

  private emitSpeakers(): void {
    for (const cb of this.speakerCbs) cb();
  }

  private touch(): void {
    this.dirty = true;
    if (this.emitScheduled) return;
    this.emitScheduled = true;
    this.schedule(() => {
      this.emitScheduled = false;
      for (const cb of this.changeCbs) cb();
    });
  }
}

function subscribe<T>(list: T[], cb: T): () => void {
  list.push(cb);
  return () => {
    const i = list.indexOf(cb);
    if (i >= 0) list.splice(i, 1);
  };
}
