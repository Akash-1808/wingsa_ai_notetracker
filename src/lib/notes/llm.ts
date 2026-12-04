import type { TranscriptLine } from "@/types/shared";
import type { LlmNotes } from "./schema";

/** One attempt failed (API error, refusal, unparseable or invalid output). summarize() decides about retrying. */
export class NotesAttemptError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "NotesAttemptError";
  }
}

export interface NotesLlm {
  /** Notes for the transcript. Cites lines by 1-based number. Throws NotesAttemptError on any failure. */
  generate(lines: readonly TranscriptLine[]): Promise<LlmNotes>;
}
