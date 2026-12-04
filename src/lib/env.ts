import "server-only";
import { z } from "zod";

// Server environment, parsed once and validated up front so a bad deploy fails at the first request
// with a clear message instead of in the middle of a recording. Never log or return the parsed values:
// they include secrets.

const EnvSchema = z
  .object({
    STT_PROVIDER: z.enum(["mock", "whisper"]).default("mock"),
    WHISPER_WS_URL: z.string().default("ws://localhost:8765/ws"),
    STT_TOKEN_SECRET: z.string().optional(),
    STT_LANGUAGE: z.string().default("en"),

    LLM_PROVIDER: z.enum(["mock", "anthropic", "gemini"]).default("mock"),
    ANTHROPIC_API_KEY: z.string().optional(),
    GEMINI_API_KEY: z.string().optional(),
    GEMINI_MODEL: z.string().default("gemini-3.1-flash-lite"),
    LLM_MODEL: z.string().default("claude-opus-5-5"),
    LLM_EFFORT: z.enum(["low", "medium", "high", "xhigh", "max"]).default("low"),

    STORAGE: z.enum(["file", "postgres"]).default("file"),
    DATA_DIR: z.string().default(".data"),
    DATABASE_URL: z.string().optional(),

    PUBLIC_BASE_URL: z.string().default("http://localhost:3000"),
    ACTION_ITEMS_WEBHOOK_URL: z.string().optional(),
  })
  .superRefine((env, ctx) => {
    const need = (ok: boolean, path: string, message: string) => {
      if (!ok) ctx.addIssue({ code: "custom", path: [path], message });
    };
    if (env.STT_PROVIDER === "whisper") {
      need(/^wss?:\/\//.test(env.WHISPER_WS_URL), "WHISPER_WS_URL", "must start with ws:// or wss://");
      need(
        (env.STT_TOKEN_SECRET?.length ?? 0) >= 32,
        "STT_TOKEN_SECRET",
        "is required with STT_PROVIDER=whisper and must be at least 32 characters",
      );
    }
    if (env.LLM_PROVIDER === "anthropic") {
      need(Boolean(env.ANTHROPIC_API_KEY), "ANTHROPIC_API_KEY", "is required with LLM_PROVIDER=anthropic");
    }
    if (env.LLM_PROVIDER === "gemini") {
      need(Boolean(env.GEMINI_API_KEY?.trim()), "GEMINI_API_KEY", "is required with LLM_PROVIDER=gemini");
    }
    if (env.STORAGE === "postgres") {
      need(Boolean(env.DATABASE_URL), "DATABASE_URL", "is required with STORAGE=postgres");
    }
    if (env.ACTION_ITEMS_WEBHOOK_URL) {
      need(/^https?:\/\//.test(env.ACTION_ITEMS_WEBHOOK_URL), "ACTION_ITEMS_WEBHOOK_URL", "must be an http(s) URL");
    }
  });

export type Env = z.infer<typeof EnvSchema>;

export class EnvError extends Error {
  constructor(problems: string[]) {
    super(`Invalid environment:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    this.name = "EnvError";
  }
}

/** Pure parser (used by tests). Empty strings count as unset, so `.env.example` values like `KEY=` are fine. */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const cleaned: Record<string, string> = {};
  for (const [k, v] of Object.entries(source)) {
    if (v !== undefined && v !== "") cleaned[k] = v;
  }
  const result = EnvSchema.safeParse(cleaned);
  if (!result.success) {
    // Paths and messages only: never echo input values, they may be secrets.
    throw new EnvError(result.error.issues.map((i) => `${i.path.join(".") || "(env)"}: ${i.message}`));
  }
  return result.data;
}

let cached: Env | undefined;

export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}

/** Tests only. */
export function resetEnvCache(): void {
  cached = undefined;
}
