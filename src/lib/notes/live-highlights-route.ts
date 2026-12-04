import "server-only";
import { z } from "zod";
import { getEnv, type Env } from "@/lib/env";
import { TranscriptLineSchema } from "@/types/schemas";
import { createRateLimiter, type RateLimiter } from "@/lib/stt/rate-limit";
import { GeminiNotesLlm } from "./gemini-llm";
import { mapHighlights } from "./highlights";
import { LlmHighlightsSchema, type LlmHighlights } from "./schema";
import type { TranscriptLine } from "@/types/shared";

const limiter = createRateLimiter(2, 60_000);
const globalLimiter = createRateLimiter(6, 60_000);
const MAX_BYTES = 256 * 1024;
const BodySchema = z.object({
  transcript: z.array(TranscriptLineSchema.extend({ isFinal: z.literal(true) })).min(1).max(100),
});

export interface LiveHighlightsRouteDeps {
  env?: Env;
  limiter?: RateLimiter;
  globalLimiter?: RateLimiter;
  generate?: (lines: readonly TranscriptLine[]) => Promise<LlmHighlights>;
}

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store", ...(status === 429 ? { "Retry-After": "60" } : {}) } });
}

export async function handleLiveHighlights(req: Request, deps: LiveHighlightsRouteDeps = {}): Promise<Response> {
  let env: Env;
  try {
    env = deps.env ?? getEnv();
  } catch {
    return json({ error: "SERVER_MISCONFIGURED" }, 500);
  }
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(req.url).origin && origin !== new URL(env.PUBLIC_BASE_URL).origin) {
    return json({ error: "FORBIDDEN_ORIGIN" }, 403);
  }
  if (env.LLM_PROVIDER !== "gemini") return json({ enabled: false, highlights: [] });
  const client = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "local";
  if (!(deps.limiter ?? limiter).hit(client) || !(deps.globalLimiter ?? globalLimiter).hit("all")) {
    return json({ error: "RATE_LIMITED" }, 429);
  }
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BYTES) return json({ error: "TOO_LARGE" }, 413);
  const raw = await req.text();
  if (Buffer.byteLength(raw, "utf8") > MAX_BYTES) return json({ error: "TOO_LARGE" }, 413);
  let body: z.infer<typeof BodySchema>;
  try {
    body = BodySchema.parse(JSON.parse(raw));
  } catch {
    return json({ error: "INVALID_BODY" }, 400);
  }
  try {
    if (!env.GEMINI_API_KEY) return json({ error: "SERVER_MISCONFIGURED" }, 500);
    const apiKey = env.GEMINI_API_KEY;
    const generate = deps.generate ?? ((lines) => new GeminiNotesLlm({
      apiKey, model: env.GEMINI_MODEL,
    }).generateHighlights(lines));
    const result = LlmHighlightsSchema.parse(await generate(body.transcript));
    return json({ enabled: true, highlights: mapHighlights(result.highlights, body.transcript) });
  } catch {
    console.error("[highlights] live generation failed");
    return json({ error: "HIGHLIGHTS_FAILED" }, 502);
  }
}
