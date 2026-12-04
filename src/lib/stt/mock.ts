import { AppError } from "@/lib/errors";
import { scriptToSttStream, scriptedMeeting, type TimedResult } from "@/fixtures/transcriptStream";
import type { AudioChunk, SttConnectOptions, SttProvider, SttResult, SttStatus } from "@/types/shared";

const SAMPLE_RATE = 16000;

export interface MockOptions {
  /** Time multiplier (tests: `?mockFast=1` gives 10). 1 = real time. */
  speed?: number;
  interimEverySec?: number;
}

/**
 * In-browser stand-in for the stt-server's scripted engine: it hears nothing, it only counts the audio it is given
 * and replays the scripted meeting against that clock. Lets the whole app be built and tested with no server.
 */
export class MockSttProvider implements SttProvider {
  private readonly speed: number;
  private readonly interimEverySec: number;
  private resultCbs: Array<(r: SttResult) => void> = [];
  private errorCbs: Array<(e: AppError) => void> = [];
  private statusCbs: Array<(s: SttStatus) => void> = [];
  private events: TimedResult[] = [];
  private cursor = 0;
  private samples = 0;
  private diarize = false;
  private open = false;
  private openSegment: string | null = null;

  constructor(options: MockOptions = {}) {
    this.speed = options.speed ?? 1;
    this.interimEverySec = options.interimEverySec ?? 0.6;
  }

  async connect(opts: SttConnectOptions): Promise<void> {
    this.diarize = opts.diarize;
    this.events = scriptToSttStream(scriptedMeeting, { source: opts.source, interimEverySec: this.interimEverySec });
    this.cursor = 0;
    this.samples = 0;
    this.open = true;
    this.status("connecting");
    this.status("open");
  }

  sendAudio(chunk: AudioChunk): void {
    if (!this.open) return;
    this.samples += chunk.pcm16.length;
    const now = (this.samples / SAMPLE_RATE) * this.speed;
    while (this.cursor < this.events.length && this.events[this.cursor].atSec <= now + 1e-9) {
      this.emit(this.events[this.cursor++].result);
    }
  }

  async finish(): Promise<void> {
    if (!this.open) return;
    // Speech was in progress: finalize that line with its complete text, as the real server does on `finish`.
    if (this.openSegment !== null) {
      const final = this.events.find((e) => e.result.isFinal && e.result.segmentId === this.openSegment);
      if (final) {
        this.cursor = Math.max(this.cursor, this.events.indexOf(final) + 1);
        this.emit(final.result);
      }
    }
    this.close();
  }

  close(): void {
    if (!this.open) return;
    this.open = false;
    this.status("closed");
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

  private emit(r: SttResult): void {
    this.openSegment = r.isFinal ? null : r.segmentId;
    const result: SttResult = { ...r, speaker: r.isFinal && this.diarize ? r.speaker : null };
    for (const cb of this.resultCbs) cb(result);
  }

  private status(s: SttStatus): void {
    for (const cb of this.statusCbs) cb(s);
  }
}
