// Fake data for building and testing without audio, a model or an LLM. Everything here matches the contracts in
// types/shared.ts, so swapping in the real piece changes no consumer code.
import type {
  AudioSource,
  MeetingNotes,
  ScriptedMeeting,
  SpeakerMap,
  SttResult,
  TranscriptLine,
} from "@/types/shared";
import { ScriptedMeetingSchema, MeetingNotesSchema } from "@/types/schemas";
import rawMeeting from "./transcript.json";
import rawNotes from "./notes.json";

/** The scripted 2-speaker, ~5 minute meeting. Parsed once so a broken fixture fails loudly at import time. */
export const scriptedMeeting: ScriptedMeeting = ScriptedMeetingSchema.parse(rawMeeting);

/** The expected notes for `scriptedMeeting`. Line ids are `fx-NN` (see `fixtureLineId`). */
export const sampleNotes: MeetingNotes = MeetingNotesSchema.parse(rawNotes);

export const fixtureLineId = (index: number): string => `fx-${String(index + 1).padStart(2, "0")}`;

export const fixtureSpeakerKey = (speaker: number): string => `spk:${speaker}`;

/** Display names for the fixture speakers, as the transcript engine's speaker map would hold them after renaming. */
export function fixtureSpeakerMap(meeting: ScriptedMeeting = scriptedMeeting): SpeakerMap {
  return {
    [fixtureSpeakerKey(0)]: meeting.speakers["0"],
    [fixtureSpeakerKey(1)]: meeting.speakers["1"],
  };
}

/** The finished transcript (final lines only), as it would be POSTed to /api/meetings. */
export function scriptToTranscriptLines(
  meeting: ScriptedMeeting = scriptedMeeting,
  source: AudioSource = "mic",
): TranscriptLine[] {
  const names = fixtureSpeakerMap(meeting);
  return meeting.lines.map((l, i) => ({
    id: fixtureLineId(i),
    source,
    speakerKey: fixtureSpeakerKey(l.speaker),
    speaker: names[fixtureSpeakerKey(l.speaker)],
    startMs: Math.round(l.startSec * 1000),
    endMs: Math.round(l.endSec * 1000),
    text: l.text,
    isFinal: true,
  }));
}

export interface TimedResult {
  /** Seconds of audio that must have been received before this result exists (the mock's clock). */
  atSec: number;
  result: SttResult;
}

export interface StreamOptions {
  source?: AudioSource;
  /** Same cadence as the stt-server: one interim per this many seconds of new speech. */
  interimEverySec?: number;
}

/**
 * Turns the script into the result stream a real STT server would send: growing interims, then a final per line,
 * all sharing a segmentId. Sorted by `atSec`. The browser mock STT, the UI fixtures and the engine tests all use this.
 */
export function scriptToSttStream(
  meeting: ScriptedMeeting = scriptedMeeting,
  { source = "mic", interimEverySec = 0.6 }: StreamOptions = {},
): TimedResult[] {
  const out: TimedResult[] = [];
  meeting.lines.forEach((line, i) => {
    const segmentId = `s${i}`;
    const words = line.text.split(/\s+/);
    const duration = line.endSec - line.startSec;
    for (let t = interimEverySec; t < duration; t += interimEverySec) {
      const n = Math.max(1, Math.round((words.length * t) / duration));
      if (n >= words.length) break; // the final carries the complete text
      out.push({
        atSec: round1(line.startSec + t),
        result: {
          source,
          segmentId,
          text: words.slice(0, n).join(" "),
          isFinal: false,
          startSec: line.startSec,
          endSec: round1(line.startSec + t),
          speaker: null,
        },
      });
    }
    out.push({
      atSec: line.endSec,
      result: {
        source,
        segmentId,
        text: line.text,
        isFinal: true,
        startSec: line.startSec,
        endSec: line.endSec,
        speaker: line.speaker,
      },
    });
  });
  return out.sort((a, b) => a.atSec - b.atSec);
}

const round1 = (n: number): number => Math.round(n * 10) / 10;
