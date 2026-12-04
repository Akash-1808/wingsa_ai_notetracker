import "server-only";
import type { Env } from "@/lib/env";
import { AnthropicNotesLlm } from "./anthropic-llm";
import type { NotesLlm } from "./llm";
import { MockNotesLlm } from "./mock-llm";

/** The notes generator the environment asks for. (Env parsing already guarantees the key exists when needed.) */
export function createNotesLlm(env: Env): NotesLlm {
  if (env.LLM_PROVIDER === "anthropic") {
    return new AnthropicNotesLlm({
      apiKey: env.ANTHROPIC_API_KEY as string,
      model: env.LLM_MODEL,
      effort: env.LLM_EFFORT,
    });
  }
  return new MockNotesLlm();
}
