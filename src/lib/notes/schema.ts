import { z } from "zod";

// What the LLM is asked to return. It cites transcript line NUMBERS (L12 -> 12); the server maps those to real line
// ids and timestamps, so the model never has to produce an id and a wrong citation is detectable.
export const LlmNotesSchema = z.object({
  summary: z.string(),
  decisions: z.array(z.object({ text: z.string(), line: z.number().int() })),
  actionItems: z.array(
    z.object({
      task: z.string(),
      owner: z.string().nullable(),
      due: z.string().nullable(),
      line: z.number().int(),
    }),
  ),
});

export type LlmNotes = z.infer<typeof LlmNotesSchema>;

export const NO_SPEECH_MESSAGE = "No speech was captured.";
export const NOTES_FAILED_MESSAGE = "We couldn't generate notes for this meeting. The full transcript is below.";
