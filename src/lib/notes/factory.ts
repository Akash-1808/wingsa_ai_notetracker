import "server-only";
import type { Env } from "@/lib/env";
import { AnthropicNotesLlm } from "./anthropic-llm";
import type { NotesLlm } from "./llm";
import { MockNotesLlm } from "./mock-llm";
import { GeminiNotesLlm } from "./gemini-llm";

/** The notes generator the environment asks for. (Env parsing already guarantees the key exists when needed.) */
export function createNotesLlm(env: Env): NotesLlm {
  if (env.LLM_PROVIDER === "gemini") {
    if (!env.GEMINI_API_KEY) throw new Error("GEMINI_API_KEY is required");
    return new GeminiNotesLlm({ apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL });
  }
  if (env.LLM_PROVIDER === "anthropic") {
    return new AnthropicNotesLlm({
      apiKey: env.ANTHROPIC_API_KEY as string,
      model: env.LLM_MODEL,
      effort: env.LLM_EFFORT,
    });
  }
  return new MockNotesLlm();
}
