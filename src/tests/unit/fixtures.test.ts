import { describe, expect, it } from "vitest";
import {
  fixtureLineId,
  sampleNotes,
  scriptedMeeting,
  scriptToSttStream,
  scriptToTranscriptLines,
} from "@/fixtures/transcriptStream";
import { MeetingNotesSchema, MeetingRecordSchema, TranscriptLineSchema } from "@/types/schemas";

describe("transcript fixture", () => {
  it("is a ~5 minute, two-speaker meeting", () => {
    expect(scriptedMeeting.lines.length).toBeGreaterThanOrEqual(40);
    expect(new Set(scriptedMeeting.lines.map((l) => l.speaker))).toEqual(new Set([0, 1]));
    const end = scriptedMeeting.lines.at(-1)!.endSec;
    expect(end).toBeGreaterThan(280);
    expect(end).toBeLessThan(330);
  });

  it("has lines in order with gaps longer than the 500 ms endpointing window", () => {
    const { lines } = scriptedMeeting;
    for (let i = 1; i < lines.length; i++) {
      expect(lines[i].startSec - lines[i - 1].endSec).toBeGreaterThanOrEqual(0.55);
    }
  });

  it("converts to valid final TranscriptLines with stable ids", () => {
    const lines = scriptToTranscriptLines();
    expect(lines).toHaveLength(scriptedMeeting.lines.length);
    for (const l of lines) expect(() => TranscriptLineSchema.parse(l)).not.toThrow();
    expect(lines[0].id).toBe("fx-01");
    expect(new Set(lines.map((l) => l.id)).size).toBe(lines.length);
    expect(lines.every((l) => l.isFinal)).toBe(true);
    expect(new Set(lines.map((l) => l.speaker))).toEqual(new Set(["Asha", "Ben"]));
  });

  it("fits a MeetingRecord", () => {
    const rec = {
      id: "A".repeat(21),
      createdAt: new Date(0).toISOString(),
      title: scriptedMeeting.title,
      durationMs: 305_500,
      transcript: scriptToTranscriptLines(),
      speakers: { "spk:0": "Asha", "spk:1": "Ben" },
      highlights: [],
      status: "ready" as const,
      notes: sampleNotes,
      notesError: null,
      timings: { summarizeMs: 4000 },
    };
    expect(() => MeetingRecordSchema.parse(rec)).not.toThrow();
  });
});

describe("notes fixture", () => {
  const lines = scriptToTranscriptLines();
  const byId = new Map(lines.map((l) => [l.id, l]));

  it("is valid and has enough content for the notes tests", () => {
    expect(() => MeetingNotesSchema.parse(sampleNotes)).not.toThrow();
    expect(sampleNotes.decisions.length).toBeGreaterThanOrEqual(2);
    expect(sampleNotes.actionItems.length).toBeGreaterThanOrEqual(3);
    expect(sampleNotes.actionItems.every((a) => a.owner)).toBe(true);
    expect(sampleNotes.actionItems.some((a) => a.due)).toBe(true);
  });

  it("points every decision and action item at a real line, with that line's timestamp", () => {
    for (const ref of [...sampleNotes.decisions, ...sampleNotes.actionItems]) {
      const line = byId.get(ref.lineId);
      expect(line, `line ${ref.lineId}`).toBeDefined();
      expect(ref.timestampMs).toBe(line!.startMs);
    }
  });

  it("uses the fx-NN id scheme", () => {
    expect(fixtureLineId(0)).toBe("fx-01");
    expect(fixtureLineId(45)).toBe("fx-46");
  });
});

describe("scriptToSttStream", () => {
  const stream = scriptToSttStream();

  it("is sorted by the audio clock", () => {
    for (let i = 1; i < stream.length; i++) expect(stream[i].atSec).toBeGreaterThanOrEqual(stream[i - 1].atSec);
  });

  it("gives every segment growing interims then exactly one final with the full text and a speaker", () => {
    scriptedMeeting.lines.forEach((line, i) => {
      const seg = stream.filter((r) => r.result.segmentId === `s${i}`);
      const finals = seg.filter((r) => r.result.isFinal);
      expect(finals).toHaveLength(1);
      expect(finals[0].result.text).toBe(line.text);
      expect(finals[0].result.speaker).toBe(line.speaker);
      expect(finals[0].atSec).toBe(line.endSec);
      expect(seg.at(-1)).toBe(finals[0]); // the final is the last event of its segment
      const interims = seg.filter((r) => !r.result.isFinal);
      let prevWords = 0;
      for (const r of interims) {
        expect(r.result.speaker).toBeNull();
        expect(line.text.startsWith(r.result.text)).toBe(true);
        const n = r.result.text.split(" ").length;
        expect(n).toBeGreaterThanOrEqual(prevWords);
        prevWords = n;
      }
    });
  });

  it("never reveals a result before the speech that produced it", () => {
    for (const { atSec, result } of stream) expect(result.endSec).toBeLessThanOrEqual(atSec + 1e-9);
  });

  it("tags the requested source", () => {
    expect(scriptToSttStream(scriptedMeeting, { source: "tab" }).every((r) => r.result.source === "tab")).toBe(true);
  });
});
