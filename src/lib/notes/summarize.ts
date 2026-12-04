import type { MeetingNotes, MeetingRecord } from "@/types/shared";
import { NotesAttemptError, type NotesLlm } from "./llm";
import { LlmNotesSchema, NOTES_FAILED_MESSAGE, NO_SPEECH_MESSAGE, type LlmNotes } from "./schema";

export type SummarizeResult = Pick<MeetingRecord, "status" | "notes" | "notesError" | "timings">;

export interface SummarizeDeps {
  now?: () => number;
  /** Called with each failed attempt (for server logs). Must not log transcript text. */
  onAttemptFailed?: (attempt: number, error: unknown) => void;
}

const MAX_ATTEMPTS = 2;

/** Checks the shape and that every cited line number exists. Throws NotesAttemptError when it does not. */
export function validateLlmNotes(raw: unknown, lineCount: number): LlmNotes {
  const parsed = LlmNotesSchema.safeParse(raw);
  if (!parsed.success) throw new NotesAttemptError("The notes did not match the expected format");
  const notes = parsed.data;
  if (notes.summary.trim() === "") throw new NotesAttemptError("The summary was empty");
  const cited = [...notes.decisions.map((d) => d.line), ...notes.actionItems.map((a) => a.line)];
  if (cited.some((n) => n < 1 || n > lineCount)) {
    throw new NotesAttemptError("The notes cited a line that is not in the transcript");
  }
  return notes;
}

/** Cited line numbers (1-based) to the real line id and timestamp. */
export function mapNotes(notes: LlmNotes, transcript: MeetingRecord["transcript"]): MeetingNotes {
  const ref = (line: number) => ({ lineId: transcript[line - 1].id, timestampMs: transcript[line - 1].startMs });
  return {
    summary: notes.summary.trim(),
    decisions: notes.decisions.map((d) => ({ text: d.text.trim(), ...ref(d.line) })),
    actionItems: notes.actionItems.map((a) => ({
      task: a.task.trim(),
      owner: a.owner?.trim() || null,
      due: a.due?.trim() || null,
      ...ref(a.line),
    })),
  };
}

/**
 * Notes for a stored meeting (plan 5.12): one attempt, then one retry; if both fail the meeting keeps its full
 * transcript and says so. An empty transcript never reaches the LLM. Never throws.
 */
export async function summarize(
  record: Pick<MeetingRecord, "transcript" | "timings">,
  llm: NotesLlm,
  deps: SummarizeDeps = {},
): Promise<SummarizeResult> {
  const now = deps.now ?? (() => performance.now());
  const t0 = now();
  const timings = (): MeetingRecord["timings"] => ({ ...record.timings, summarizeMs: Math.round(now() - t0) });
  const lines = record.transcript;

  if (lines.length === 0) {
    return { status: "transcript_only", notes: null, notesError: NO_SPEECH_MESSAGE, timings: timings() };
  }

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const notes = mapNotes(validateLlmNotes(await llm.generate(lines), lines.length), lines);
      return { status: "ready", notes, notesError: null, timings: timings() };
    } catch (e) {
      deps.onAttemptFailed?.(attempt, e);
    }
  }
  return { status: "transcript_only", notes: null, notesError: NOTES_FAILED_MESSAGE, timings: timings() };
}
