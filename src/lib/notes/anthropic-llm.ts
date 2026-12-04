import "server-only";
import type { TranscriptLine } from "@/types/shared";
import { NotesAttemptError, type NotesLlm } from "./llm";
import { SYSTEM_PROMPT, renderTranscript } from "./prompt";
import { LlmNotesSchema, type LlmNotes } from "./schema";

export interface AnthropicLlmOptions {
  apiKey: string;
  model: string;
  effort: "low" | "medium" | "high" | "xhigh" | "max";
}

/**
 * Claude via the Messages API with structured output (plan 5.12). Notes use `effort`, not a thinking budget; this
 * model family takes no temperature and no assistant prefill, so none is sent.
 */
export class AnthropicNotesLlm implements NotesLlm {
  constructor(private readonly opts: AnthropicLlmOptions) {}

  async generate(lines: readonly TranscriptLine[]): Promise<LlmNotes> {
    // Loaded on first use so mock deployments never import the SDK.
    const { default: Anthropic } = await import("@anthropic-ai/sdk");
    const { zodOutputFormat } = await import("@anthropic-ai/sdk/helpers/zod");
    const client = new Anthropic({ apiKey: this.opts.apiKey });

    try {
      const res = await client.messages.parse({
        model: this.opts.model,
        max_tokens: 16000,
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: renderTranscript(lines) }],
        output_config: { effort: this.opts.effort, format: zodOutputFormat(LlmNotesSchema) },
      });
      if (res.stop_reason === "refusal") throw new NotesAttemptError("The model declined to write notes");
      if (!res.parsed_output) throw new NotesAttemptError(`No parsable notes (stop reason: ${res.stop_reason})`);
      return res.parsed_output;
    } catch (e) {
      if (e instanceof NotesAttemptError) throw e;
      // Any SDK error (rate limit, overload, timeout, bad request): one failed attempt. Never include the key.
      const status = typeof e === "object" && e !== null && "status" in e ? ` (HTTP ${String((e as { status: unknown }).status)})` : "";
      throw new NotesAttemptError(`Notes request failed${status}`, { cause: e });
    }
  }
}
