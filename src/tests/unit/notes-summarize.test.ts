import { describe, expect, it, vi } from "vitest";
import { scriptToTranscriptLines, scriptedMeeting } from "@/fixtures/transcriptStream";
import { NotesAttemptError, type NotesLlm } from "@/lib/notes/llm";
import { MockNotesLlm } from "@/lib/notes/mock-llm";
import { formatClock, renderTranscript, SYSTEM_PROMPT } from "@/lib/notes/prompt";
import { NOTES_FAILED_MESSAGE, NO_SPEECH_MESSAGE, type LlmNotes } from "@/lib/notes/schema";
import { mapNotes, summarize, validateLlmNotes } from "@/lib/notes/summarize";
import type { TranscriptLine } from "@/types/shared";

const transcript: TranscriptLine[] = [
  { id: "a1", source: "mic", speakerKey: "spk:0", speaker: "Asha", startMs: 0, endMs: 4000, text: "Let's go with the queue.", isFinal: true },
  { id: "b2", source: "mic", speakerKey: "spk:1", speaker: "Ben", startMs: 65_000, endMs: 70_000, text: "I'll send the doc by Friday.", isFinal: true },
  { id: "c3", source: "mic", speakerKey: "spk:0", speaker: "Asha", startMs: 3_725_000, endMs: 3_730_000, text: "Thanks all.", isFinal: true },
];

const good: LlmNotes = {
  summary: "  They chose the queue.  ",
  decisions: [{ text: " Use the queue ", line: 1 }],
  actionItems: [{ task: "Send the doc", owner: " Ben ", due: "by Friday", line: 2 }],
};

const fakeLlm = (...outcomes: Array<LlmNotes | Error>): NotesLlm & { calls: number } => {
  const llm = {
    calls: 0,
    async generate() {
      const o = outcomes[Math.min(llm.calls, outcomes.length - 1)];
      llm.calls += 1;
      if (o instanceof Error) throw o;
      return o;
    },
  };
  return llm;
};

describe("prompt", () => {
  it("formats the clock as mm:ss, past an hour too", () => {
    expect([0, 59_999, 65_000, 3_725_000].map(formatClock)).toEqual(["00:00", "00:59", "01:05", "62:05"]);
  });

  it("numbers lines from 1 with time and speaker", () => {
    expect(renderTranscript(transcript).split("\n")).toEqual([
      "L1 [00:00] Asha: Let's go with the queue.",
      "L2 [01:05] Ben: I'll send the doc by Friday.",
      "L3 [62:05] Asha: Thanks all.",
    ]);
  });

  it("collapses whitespace inside a line so one line stays one line", () => {
    const out = renderTranscript([{ ...transcript[0], text: "two\nlines   here" }]);
    expect(out).toBe("L1 [00:00] Asha: two lines here");
  });

  it("the system prompt covers the rules that matter", () => {
    for (const phrase of ["3 to 6 sentences", "automatic speech recognition", "Never invent", "line number"]) {
      expect(SYSTEM_PROMPT.toLowerCase()).toContain(phrase.toLowerCase());
    }
  });
});

describe("validateLlmNotes", () => {
  it("accepts well-formed notes", () => {
    expect(validateLlmNotes(good, 3)).toEqual(good);
  });

  it.each([
    ["missing fields", { summary: "x" }],
    ["a string line number", { ...good, decisions: [{ text: "x", line: "1" }] }],
    ["a fractional line number", { ...good, decisions: [{ text: "x", line: 1.5 }] }],
    ["an empty summary", { ...good, summary: "  " }],
    ["line 0", { ...good, decisions: [{ text: "x", line: 0 }] }],
    ["a line past the end", { ...good, actionItems: [{ task: "t", owner: null, due: null, line: 4 }] }],
    ["not an object", "notes"],
  ])("rejects %s", (_n, raw) => {
    expect(() => validateLlmNotes(raw, 3)).toThrow(NotesAttemptError);
  });
});

describe("mapNotes", () => {
  it("maps line numbers to line ids and start times, and tidies strings", () => {
    expect(mapNotes(good, transcript)).toEqual({
      summary: "They chose the queue.",
      decisions: [{ text: "Use the queue", lineId: "a1", timestampMs: 0 }],
      actionItems: [{ task: "Send the doc", owner: "Ben", due: "by Friday", lineId: "b2", timestampMs: 65_000 }],
    });
  });

  it("blank owner and due become null", () => {
    const notes = mapNotes({ ...good, actionItems: [{ task: "t", owner: " ", due: "", line: 3 }] }, transcript);
    expect(notes.actionItems[0]).toMatchObject({ owner: null, due: null, lineId: "c3" });
  });
});

describe("summarize", () => {
  const record = { transcript, timings: {} };
  let t = 0;
  const now = () => (t += 100);

  it("success on the first attempt: ready with mapped ids and a timing", async () => {
    const llm = fakeLlm(good);
    const r = await summarize(record, llm, { now });
    expect(llm.calls).toBe(1);
    expect(r.status).toBe("ready");
    expect(r.notes?.decisions[0].lineId).toBe("a1");
    expect(r.notesError).toBeNull();
    expect(r.timings.summarizeMs).toBeGreaterThan(0);
  });

  it("one failure then success is still ready", async () => {
    const llm = fakeLlm(new NotesAttemptError("overloaded"), good);
    const failed = vi.fn();
    const r = await summarize(record, llm, { onAttemptFailed: failed });
    expect(llm.calls).toBe(2);
    expect(r.status).toBe("ready");
    expect(failed).toHaveBeenCalledTimes(1);
    expect(failed.mock.calls[0][0]).toBe(1);
  });

  it("two failures give transcript_only with the standard message", async () => {
    const llm = fakeLlm(new NotesAttemptError("a"), new Error("b"));
    const r = await summarize(record, llm);
    expect(llm.calls).toBe(2);
    expect(r).toMatchObject({ status: "transcript_only", notes: null, notesError: NOTES_FAILED_MESSAGE });
    expect(NOTES_FAILED_MESSAGE).toBe("We couldn't generate notes for this meeting. The full transcript is below.");
  });

  it("bad line numbers count as a failed attempt (retried, then transcript_only)", async () => {
    const bad: LlmNotes = { ...good, decisions: [{ text: "x", line: 99 }] };
    const llm = fakeLlm(bad);
    expect((await summarize(record, llm)).status).toBe("transcript_only");
    expect(llm.calls).toBe(2);
  });

  it("a bad first answer and a good second one recovers", async () => {
    const llm = fakeLlm({ ...good, decisions: [{ text: "x", line: 99 }] }, good);
    expect((await summarize(record, llm)).status).toBe("ready");
  });

  it("an empty transcript never calls the LLM", async () => {
    const llm = fakeLlm(good);
    const r = await summarize({ transcript: [], timings: {} }, llm);
    expect(llm.calls).toBe(0);
    expect(r).toMatchObject({ status: "transcript_only", notes: null, notesError: NO_SPEECH_MESSAGE });
  });

  it("keeps earlier timings", async () => {
    const r = await summarize({ transcript, timings: {} }, fakeLlm(good));
    expect(Object.keys(r.timings)).toEqual(["summarizeMs"]);
  });

  it("maps and deduplicates AI highlights while preserving manual and live highlights", async () => {
    const llm = fakeLlm({ ...good, highlights: [{ label: "Queue selected", line: 1 }, { label: "Queue agreed", line: 1 }] });
    const manual = { id: "manual", timestampMs: 2000, label: "Important" };
    const first = await summarize({ ...record, highlights: [manual] }, llm);
    expect(first.highlights).toHaveLength(2);
    expect(first.highlights).toContainEqual(manual);
    expect(first.highlights[0]).toMatchObject({ id: expect.stringMatching(/^ai-/), timestampMs: 0, label: "Queue agreed" });
    const second = await summarize({ ...record, highlights: first.highlights }, llm);
    expect(second.highlights).toEqual(first.highlights);
  });

  it("invalid highlight references trigger retry and preserve highlights on failure", async () => {
    const llm = fakeLlm({ ...good, highlights: [{ label: "Invalid", line: 100 }] });
    const highlights = [{ id: "manual", timestampMs: 0 }];
    const result = await summarize({ ...record, highlights }, llm);
    expect(result.status).toBe("transcript_only");
    expect(result.highlights).toEqual(highlights);
    expect(llm.calls).toBe(2);
  });
});

describe("MockNotesLlm", () => {
  it("finds decisions and action items by keyword, owner = speaker, due from the wording", async () => {
    const out = await new MockNotesLlm().generate(transcript);
    expect(out.decisions).toEqual([{ text: "Let's go with the queue.", line: 1 }]);
    expect(out.actionItems).toEqual([{ task: "I'll send the doc by Friday.", owner: "Ben", due: "by Friday", line: 2 }]);
    expect(out.summary).toContain("Asha and Ben");
  });

  it("gives an action item with no due date a null due", async () => {
    const out = await new MockNotesLlm().generate([{ ...transcript[1], text: "I will update the wiki." }]);
    expect(out.actionItems[0].due).toBeNull();
  });

  it("passes the validator on the scripted meeting, with at least one decision and one action item", async () => {
    const lines = scriptToTranscriptLines(scriptedMeeting);
    const out = await new MockNotesLlm().generate(lines);
    expect(out.decisions.length).toBeGreaterThanOrEqual(1);
    expect(out.actionItems.length).toBeGreaterThanOrEqual(1);
    expect(() => validateLlmNotes(out, lines.length)).not.toThrow();
  });

  it("is deterministic", async () => {
    const lines = scriptToTranscriptLines(scriptedMeeting);
    const llm = new MockNotesLlm();
    expect(await llm.generate(lines)).toEqual(await llm.generate(lines));
  });
});
