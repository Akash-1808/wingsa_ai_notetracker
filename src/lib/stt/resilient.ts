import { AppError } from "@/lib/errors";
import type { AudioChunk, SttConnectOptions, SttProvider, SttResult, SttStatus } from "@/types/shared";

// Keeps a recording alive across dropped connections (plan 5.7).
//
// It wraps a factory of single-connection providers. Every chunk goes into a ring buffer of the last few seconds.
// When the connection drops it reconnects with `resume: true` (new token, backoff 0.5, 1, 2, 4, 8 s), then re-sends
// the audio after the last final and adds the seconds already acknowledged to every result's times, so the layers
// above see one continuous stream. After the last retry it reports STT_GAVE_UP and the app keeps what it has.

export interface ResilientDeps {
  backoffMs?: number[];
  /** How much recent audio to keep for re-sending while connected. */
  bufferSec?: number;
  /** While reconnecting, keep up to this much (so a long outage does not lose the start of the gap). */
  outageBufferSec?: number;
  sleep?: (ms: number) => Promise<void>;
}

interface Buffered {
  chunk: AudioChunk;
  startSec: number; // seconds of audio since the stream started, counted in samples
}

export class ResilientProvider implements SttProvider {
  private readonly factory: () => SttProvider;
  private readonly backoffMs: number[];
  private readonly bufferSec: number;
  private readonly outageBufferSec: number;
  private readonly sleep: (ms: number) => Promise<void>;

  private resultCbs: Array<(r: SttResult) => void> = [];
  private errorCbs: Array<(e: AppError) => void> = [];
  private statusCbs: Array<(s: SttStatus) => void> = [];

  private opts: SttConnectOptions | null = null;
  private inner: SttProvider | null = null;
  private connected = false;
  private userClosed = false;
  private finishing = false;
  private gaveUp = false;
  private reconnecting: Promise<void> | null = null;
  private status: SttStatus | null = null;

  private buffer: Buffered[] = [];
  private streamSec = 0; // audio seconds handed to sendAudio so far
  private offsetSec = 0; // audio seconds before the current connection's first sample
  private lastFinalEndSec = 0; // on the stream timeline
  private openSegments = new Set<string>(); // interims shown whose final has not arrived

  constructor(factory: () => SttProvider, deps: ResilientDeps = {}) {
    this.factory = factory;
    this.backoffMs = deps.backoffMs ?? [500, 1000, 2000, 4000, 8000];
    this.bufferSec = deps.bufferSec ?? 10;
    this.outageBufferSec = deps.outageBufferSec ?? 30;
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  async connect(opts: SttConnectOptions): Promise<void> {
    this.opts = opts;
    this.setStatus("connecting");
    const inner = this.factory();
    this.attach(inner);
    try {
      await inner.connect(opts);
    } catch (e) {
      inner.close();
      this.inner = null;
      this.setStatus("closed");
      throw e;
    }
    this.connected = true;
    this.setStatus("open");
  }

  sendAudio(chunk: AudioChunk): void {
    if (this.userClosed || this.gaveUp) return;
    const startSec = this.streamSec;
    this.streamSec += chunk.durationMs / 1000;
    this.buffer.push({ chunk, startSec });
    const keep = this.connected ? this.bufferSec : this.outageBufferSec;
    while (this.buffer.length > 0 && this.streamSec - this.buffer[0].startSec > keep) this.buffer.shift();
    if (this.connected) this.inner?.sendAudio(chunk);
  }

  async finish(): Promise<void> {
    this.finishing = true;
    if (this.reconnecting) await this.reconnecting.catch(() => {});
    if (this.inner && this.connected && !this.gaveUp) {
      await this.inner.finish();
    }
    this.connected = false;
    this.setStatus("closed");
  }

  close(): void {
    this.userClosed = true;
    this.connected = false;
    this.inner?.close();
    this.setStatus("closed");
  }

  onResult(cb: (r: SttResult) => void): void {
    this.resultCbs.push(cb);
  }
  onError(cb: (e: AppError) => void): void {
    this.errorCbs.push(cb);
  }
  onStatus(cb: (s: SttStatus) => void): void {
    this.statusCbs.push(cb);
  }

  // ---- internals --------------------------------------------------------------------------------------------------

  private attach(inner: SttProvider): void {
    this.inner = inner;
    inner.onResult((r) => {
      if (inner !== this.inner) return; // a connection we already replaced
      const result: SttResult = { ...r, startSec: r.startSec + this.offsetSec, endSec: r.endSec + this.offsetSec };
      if (result.isFinal) {
        this.openSegments.delete(result.segmentId);
        this.lastFinalEndSec = Math.max(this.lastFinalEndSec, result.endSec);
      } else {
        this.openSegments.add(result.segmentId);
      }
      for (const cb of this.resultCbs) cb(result);
    });
    // Errors from one connection are not shown by themselves: a drop is reported once, below.
    inner.onError(() => {});
    inner.onStatus((s) => {
      if (inner !== this.inner || s !== "closed") return;
      if (this.userClosed || this.finishing || !this.connected) return;
      this.connected = false;
      this.reconnecting ??= this.reconnect().finally(() => {
        this.reconnecting = null;
      });
    });
  }

  private async reconnect(): Promise<void> {
    const opts = this.opts;
    if (!opts) return;
    this.setStatus("reconnecting");
    this.emitError(new AppError("STT_CONNECTION_LOST"));
    this.retractOpenSegments(opts);

    for (const delay of this.backoffMs) {
      await this.sleep(delay);
      if (this.userClosed) return;

      const fromSec = this.resumePoint();
      const next = this.factory();
      this.offsetSec = fromSec;
      this.attach(next);
      try {
        await next.connect({ ...opts, resume: true });
      } catch {
        next.close();
        this.inner = null;
        continue;
      }
      if (this.userClosed) {
        next.close();
        return;
      }
      // Anything buffered while connecting is included: this reads the live buffer.
      for (const b of this.buffer) if (b.startSec >= fromSec - 1e-6) next.sendAudio(b.chunk);
      this.connected = true;
      this.setStatus("open");
      return;
    }

    this.gaveUp = true;
    this.inner = null;
    this.emitError(new AppError("STT_GAVE_UP"));
    this.setStatus("closed");
  }

  /** Where the new connection's audio starts: the first buffered chunk that was not entirely before the last final. */
  private resumePoint(): number {
    const first = this.buffer.find((b) => b.startSec + b.chunk.durationMs / 1000 > this.lastFinalEndSec + 1e-6);
    return first ? first.startSec : this.streamSec;
  }

  /** The server restarts the open segment under a new id after a resume, so remove the grey text of the old one. */
  private retractOpenSegments(opts: SttConnectOptions): void {
    for (const segmentId of this.openSegments) {
      const gone: SttResult = {
        source: opts.source,
        segmentId,
        text: "",
        isFinal: true,
        startSec: this.lastFinalEndSec,
        endSec: this.lastFinalEndSec,
        speaker: null,
      };
      for (const cb of this.resultCbs) cb(gone);
    }
    this.openSegments.clear();
  }

  private emitError(e: AppError): void {
    for (const cb of this.errorCbs) cb(e);
  }

  private setStatus(s: SttStatus): void {
    if (this.status === s) return;
    this.status = s;
    for (const cb of this.statusCbs) cb(s);
  }
}
