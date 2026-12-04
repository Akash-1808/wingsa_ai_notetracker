import { beforeEach, describe, expect, it, vi } from "vitest";
import { GeminiNotesLlm } from "@/lib/notes/gemini-llm";
import { createNotesLlm } from "@/lib/notes/factory";
import { parseEnv } from "@/lib/env";
import { NotesAttemptError } from "@/lib/notes/llm";
import { scriptToTranscriptLines, scriptedMeeting } from "@/fixtures/transcriptStream";

const { generateContent, ctor } = vi.hoisted(() => ({ generateContent: vi.fn(), ctor: vi.fn() }));
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    models = { generateContent };
    constructor(options: unknown) { ctor(options); }
  },
  ApiError: class extends Error { status = 429; },
}));

const lines = scriptToTranscriptLines(scriptedMeeting).slice(0, 3);
const notes = { summary: "A summary.", decisions: [], actionItems: [], highlights: [{ label: "A moment.", line: 1 }] };
const llm = new GeminiNotesLlm({ apiKey: "test-key", model: "gemini-3.1-flash-lite" });
const response = (text: string, finishReason = "STOP") => ({ text, candidates: [{ finishReason }] });

beforeEach(() => { generateContent.mockReset(); ctor.mockReset(); });

describe("GeminiNotesLlm", () => {
  it("uses the official SDK with a numbered transcript and structured output, without client-side credentials", async () => {
    generateContent.mockResolvedValue(response(JSON.stringify(notes)));
    expect(await llm.generate(lines)).toEqual(notes);
    expect(ctor).toHaveBeenCalledWith({ apiKey: "test-key" });
    const request = generateContent.mock.calls[0][0];
    expect(request.model).toBe("gemini-3.1-flash-lite");
    expect(request.contents).toContain("L1 [");
    expect(request.config).toMatchObject({ responseMimeType: "application/json", httpOptions: { timeout: 20_000, retryOptions: { attempts: 1 } } });
    expect(request.config.responseJsonSchema.properties).toHaveProperty("highlights");
    expect(request.config.systemInstruction).toContain("Never invent");
  });

  it.each([
    ["malformed JSON", response("{")],
    ["missing required highlights", response(JSON.stringify({ summary: "x", decisions: [], actionItems: [] }))],
    ["truncated output", response(JSON.stringify(notes), "MAX_TOKENS")],
    ["blocked output", { promptFeedback: { blockReason: "SAFETY" } }],
    ["empty output", response("")],
  ])("rejects %s", async (_name, result) => {
    generateContent.mockResolvedValue(result);
    await expect(llm.generate(lines)).rejects.toThrow(NotesAttemptError);
  });

  it("never exposes provider error bodies or keys", async () => {
    generateContent.mockRejectedValue(new Error("test-key and private transcript"));
    await expect(llm.generate(lines)).rejects.toThrow("Gemini notes request failed");
    const error = await llm.generate(lines).catch((e: Error) => e);
    expect(String(error)).not.toContain("test-key");
    expect(String(error)).not.toContain("private transcript");
  });

  it("uses the smaller highlights schema for live requests", async () => {
    generateContent.mockResolvedValue(response(JSON.stringify({ highlights: notes.highlights })));
    expect(await llm.generateHighlights(lines)).toEqual({ highlights: notes.highlights });
    expect(generateContent.mock.calls[0][0].config.responseJsonSchema.properties).not.toHaveProperty("summary");
  });

  it("the factory selects Gemini only when configured", () => {
    expect(createNotesLlm(parseEnv({ LLM_PROVIDER: "gemini", GEMINI_API_KEY: "test-key" }))).toBeInstanceOf(GeminiNotesLlm);
  });
});
