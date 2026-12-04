import { describe, expect, it } from "vitest";
import { EnvError, parseEnv } from "@/lib/env";

const SECRET = "s".repeat(32);

describe("parseEnv", () => {
  it("defaults to all-mock offline mode", () => {
    const env = parseEnv({});
    expect(env.STT_PROVIDER).toBe("mock");
    expect(env.LLM_PROVIDER).toBe("mock");
    expect(env.STORAGE).toBe("file");
    expect(env.LLM_MODEL).toBe("claude-opus-5-5");
    expect(env.LLM_EFFORT).toBe("low");
    expect(env.DATA_DIR).toBe(".data");
  });

  it("treats empty values as unset (like .env.example)", () => {
    const env = parseEnv({ STT_TOKEN_SECRET: "", ANTHROPIC_API_KEY: "", DATABASE_URL: "", STT_PROVIDER: "" });
    expect(env.STT_PROVIDER).toBe("mock");
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
  });

  it("accepts a complete real-provider setup", () => {
    const env = parseEnv({
      STT_PROVIDER: "whisper",
      WHISPER_WS_URL: "wss://stt.example.com/ws",
      STT_TOKEN_SECRET: SECRET,
      LLM_PROVIDER: "anthropic",
      ANTHROPIC_API_KEY: "k",
      STORAGE: "postgres",
      DATABASE_URL: "postgres://u:p@h/db",
    });
    expect(env.WHISPER_WS_URL).toBe("wss://stt.example.com/ws");
  });

  it("requires a long secret and a ws URL for whisper", () => {
    expect(() => parseEnv({ STT_PROVIDER: "whisper" })).toThrow(/STT_TOKEN_SECRET/);
    expect(() => parseEnv({ STT_PROVIDER: "whisper", STT_TOKEN_SECRET: "short" })).toThrow(/STT_TOKEN_SECRET/);
    expect(() =>
      parseEnv({ STT_PROVIDER: "whisper", STT_TOKEN_SECRET: SECRET, WHISPER_WS_URL: "http://x/ws" }),
    ).toThrow(/WHISPER_WS_URL/);
  });

  it("requires the key for anthropic and the url for postgres", () => {
    expect(() => parseEnv({ LLM_PROVIDER: "anthropic" })).toThrow(/ANTHROPIC_API_KEY/);
    expect(() => parseEnv({ STORAGE: "postgres" })).toThrow(/DATABASE_URL/);
  });

  it("requires a Gemini key and keeps its model separate from Anthropic", () => {
    expect(() => parseEnv({ LLM_PROVIDER: "gemini" })).toThrow(/GEMINI_API_KEY/);
    expect(() => parseEnv({ LLM_PROVIDER: "gemini", GEMINI_API_KEY: "  " })).toThrow(/GEMINI_API_KEY/);
    const env = parseEnv({ LLM_PROVIDER: "gemini", GEMINI_API_KEY: "test-key" });
    expect(env.GEMINI_MODEL).toBe("gemini-3.1-flash-lite");
    expect(env.LLM_MODEL).toBe("claude-opus-5-5");
  });

  it("rejects unknown enum values and a non-http webhook", () => {
    expect(() => parseEnv({ STT_PROVIDER: "deepgram" })).toThrow(EnvError);
    expect(() => parseEnv({ LLM_EFFORT: "ultra" })).toThrow(EnvError);
    expect(() => parseEnv({ ACTION_ITEMS_WEBHOOK_URL: "ftp://x" })).toThrow(/ACTION_ITEMS_WEBHOOK_URL/);
  });

  it("never puts secret values in the error message", () => {
    const secret = "do-not-leak-this-value-0123456789";
    try {
      parseEnv({ STT_PROVIDER: "whisper", STT_TOKEN_SECRET: secret, WHISPER_WS_URL: "http://wrong" });
      throw new Error("should have thrown");
    } catch (e) {
      expect(String(e)).not.toContain(secret);
    }
  });
});
