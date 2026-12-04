import { beforeEach, describe, expect, it, vi } from "vitest";
import { AnthropicNotesLlm } from "@/lib/notes/anthropic-llm";
import { NotesAttemptError } from "@/lib/notes/llm";
import type { TranscriptLine } from "@/types/shared";

const parse = vi.fn();
const ctor = vi.fn();

vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { parse };
    constructor(opts: unknown) {
      ctor(opts);
    }
  },
}));

const lines: TranscriptLine[] = [
  { id: "a", source: "mic", speakerKey: "spk:0", speaker: "Asha", startMs: 0, endMs: 1000, text: "Hello there", isFinal: true },
];
const llm = new AnthropicNotesLlm({ apiKey: "sk-test-not-real", model: "claude-opus-5-5", effort: "low" });
const notes = { summary: "s", decisions: [], actionItems: [] };

beforeEach(() => {
  parse.mockReset();
  ctor.mockReset();
});

describe("AnthropicNotesLlm", () => {
  it("sends the model, system prompt, numbered transcript and effort, and nothing the model rejects", async () => {
    parse.mockResolvedValue({ stop_reason: "end_turn", parsed_output: notes });
    expect(await llm.generate(lines)).toEqual(notes);
    expect(ctor).toHaveBeenCalledWith({ apiKey: "sk-test-not-real" });
    const params = parse.mock.calls[0][0];
    expect(params).toMatchObject({
      model: "claude-opus-5-5",
      max_tokens: 16000,
      messages: [{ role: "user", content: "L1 [00:00] Asha: Hello there" }],
      output_config: { effort: "low" },
    });
    expect(params.system).toContain("meeting");
    expect(params.output_config.format).toBeDefined();
    for (const banned of ["temperature", "top_p", "top_k", "thinking"]) expect(params).not.toHaveProperty(banned);
    expect(params.messages).toHaveLength(1); // no assistant prefill
  });

  it("a refusal is a failed attempt", async () => {
    parse.mockResolvedValue({ stop_reason: "refusal", parsed_output: null });
    await expect(llm.generate(lines)).rejects.toThrow(NotesAttemptError);
  });

  it("no parsed output (e.g. cut off) is a failed attempt", async () => {
    parse.mockResolvedValue({ stop_reason: "max_tokens", parsed_output: null });
    await expect(llm.generate(lines)).rejects.toThrow(/stop reason: max_tokens/);
  });

  it("an API error becomes a failed attempt that does not leak the key", async () => {
    parse.mockRejectedValue(Object.assign(new Error("401 invalid x-api-key sk-test-not-real"), { status: 401 }));
    const err = await llm.generate(lines).catch((e) => e);
    expect(err).toBeInstanceOf(NotesAttemptError);
    expect(err.message).toBe("Notes request failed (HTTP 401)");
    expect(err.message).not.toContain("sk-test");
  });
});
