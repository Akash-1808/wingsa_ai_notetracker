// Shared contracts (plan section 4.1). Frozen after M1: changes need a row under Decisions in docs/progress.md.
import type { AppError } from "@/lib/errors";

export type AudioSource = "mic" | "tab";

export interface AudioChunk {
  source: AudioSource;
  pcm16: Int16Array; // 16 kHz mono
  capturedAtMs: number; // performance.now() at the START of the chunk
  durationMs: number;
}

export interface SttResult {
  source: AudioSource;
  segmentId: string; // stable from first interim to final, unique per connection
  text: string;
  isFinal: boolean;
  startSec: number; // seconds since this source's stream start
  endSec: number;
  speaker: number | null; // diarization cluster id (finals only); null = unknown / not diarized
}

export interface TranscriptLine {
  id: string; // nanoid(10), stable from interim to final
  source: AudioSource;
  speakerKey: string; // "mic", "tab", "spk:0", "spk:1" ... (raw identity)
  speaker: string; // display name from the speaker map
  startMs: number; // ms from recording start
  endMs: number;
  text: string;
  isFinal: boolean;
  lagMs?: number;
}

export type SpeakerMap = Record<string, string>;

export interface Highlight {
  id: string;
  timestampMs: number;
  label?: string;
}

export interface NoteRef {
  lineId: string;
  timestampMs: number;
}

export interface MeetingNotes {
  summary: string;
  decisions: ({ text: string } & NoteRef)[];
  actionItems: ({ task: string; owner: string | null; due: string | null } & NoteRef)[];
}

export type MeetingStatus = "pending" | "ready" | "transcript_only";

export interface MeetingRecord {
  id: string;
  createdAt: string;
  title: string;
  durationMs: number;
  transcript: TranscriptLine[]; // final lines only, speaker resolved
  speakers: SpeakerMap;
  highlights: Highlight[];
  status: MeetingStatus;
  notes: MeetingNotes | null;
  notesError: string | null;
  timings: { summarizeMs?: number };
}

export interface SttTokenResponse {
  provider: "mock" | "whisper";
  token?: string; // HMAC token, 60 s
  expiresAt?: number; // epoch ms
  wsUrl?: string;
}

export interface SttConnectOptions {
  sessionId: string; // recording session id (same for all sources of one recording)
  source: AudioSource;
  language: string | null; // null = auto-detect
  diarize: boolean; // true only when exactly one source is recorded
  resume: boolean; // true on reconnect: server re-attaches speaker clusters
}

export type SttStatus = "connecting" | "open" | "reconnecting" | "closed";

export interface SttProvider {
  connect(opts: SttConnectOptions): Promise<void>;
  sendAudio(chunk: AudioChunk): void;
  finish(): Promise<void>; // flush the open segment, wait for "finished" (max 3 s), close
  close(): void; // hard close
  onResult(cb: (r: SttResult) => void): void;
  onError(cb: (e: AppError) => void): void;
  onStatus(cb: (s: SttStatus) => void): void;
}

// ---- Fixture shape (fixtures/transcript.json): a scripted meeting used by the mock STT,
// the scripted stt-server engine, and the notes tests. Not part of the runtime contracts above.
export interface ScriptLine {
  startSec: number;
  endSec: number;
  speaker: 0 | 1;
  text: string;
}

export interface ScriptedMeeting {
  title: string;
  speakers: { "0": string; "1": string };
  lines: ScriptLine[];
}
