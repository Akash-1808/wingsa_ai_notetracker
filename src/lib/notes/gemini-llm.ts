import "server-only";
import { z } from "zod";
import type { TranscriptLine } from "@/types/shared";
import { NotesAttemptError, type NotesLlm } from "./llm";
import { HIGHLIGHTS_PROMPT, SYSTEM_PROMPT, renderTranscript } from "./prompt";
import { GeminiNotesSchema, LlmHighlightsSchema, type LlmHighlights, type LlmNotes } from "./schema";

export class GeminiNotesLlm implements NotesLlm {
  constructor(private readonly opts: { apiKey: string; model: string }) {}

  generate(lines: readonly TranscriptLine[]): Promise<LlmNotes> {
    return this.request(lines, SYSTEM_PROMPT, GeminiNotesSchema);
  }

  generateHighlights(lines: readonly TranscriptLine[]): Promise<LlmHighlights> {
    return this.request(lines, HIGHLIGHTS_PROMPT, LlmHighlightsSchema);
  }

  private async request<T>(lines: readonly TranscriptLine[], system: string, schema: z.ZodType<T>): Promise<T> {
    const { GoogleGenAI, ApiError } = await import("@google/genai");
    const client = new GoogleGenAI({ apiKey: this.opts.apiKey });
    try {
      const response = await client.models.generateContent({
        model: this.opts.model,
        contents: renderTranscript(lines),
        config: {
          systemInstruction: system,
          responseMimeType: "application/json",
          responseJsonSchema: z.toJSONSchema(schema),
          maxOutputTokens: 8192,
          httpOptions: { timeout: 20_000, retryOptions: { attempts: 1 } },
        },
      });
      if (response.promptFeedback?.blockReason || response.candidates?.[0]?.finishReason !== "STOP") {
        throw new NotesAttemptError("Gemini did not complete the notes");
      }
      if (!response.text) throw new NotesAttemptError("Gemini returned no notes");
      return schema.parse(JSON.parse(response.text));
    } catch (error) {
      if (error instanceof NotesAttemptError) throw error;
      const status = error instanceof ApiError ? ` (HTTP ${error.status})` : "";
      throw new NotesAttemptError(`Gemini notes request failed${status}`);
    }
  }
}
