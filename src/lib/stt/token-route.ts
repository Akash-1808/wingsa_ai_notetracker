import "server-only";
import { z } from "zod";
import { getEnv } from "@/lib/env";
import type { SttTokenResponse } from "@/types/shared";
import { createRateLimiter, type RateLimiter } from "./rate-limit";
import { issueSttToken } from "./token";

// The logic of POST /api/stt-token, separate from the route file so it can be tested with plain Requests.

const BodySchema = z.object({
  sessionId: z.string().min(1).max(64),
  source: z.enum(["mic", "tab"]),
});

const defaultLimiter = createRateLimiter(30, 60_000);

export interface TokenRouteDeps {
  limiter?: RateLimiter;
  now?: () => number;
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/** A browser call from another site must not mint tokens. A call without Origin (curl, server to server) is allowed. */
function originAllowed(req: Request, publicBaseUrl: string): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return false;
  }
  const hosts = new Set<string>();
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (host) hosts.add(host);
  try {
    hosts.add(new URL(publicBaseUrl).host);
  } catch {
    /* ignore a bad PUBLIC_BASE_URL: the Host header still applies */
  }
  return hosts.has(originHost);
}

function clientKey(req: Request): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "local";
}

export async function handleSttToken(req: Request, deps: TokenRouteDeps = {}): Promise<Response> {
  let env;
  try {
    env = getEnv();
  } catch {
    // Misconfigured server: say so without echoing any value.
    return json({ error: "SERVER_MISCONFIGURED" }, 500);
  }

  if (!originAllowed(req, env.PUBLIC_BASE_URL)) return json({ error: "FORBIDDEN_ORIGIN" }, 403);
  if (!(deps.limiter ?? defaultLimiter).hit(clientKey(req), deps.now?.())) return json({ error: "RATE_LIMITED" }, 429);

  let body: z.infer<typeof BodySchema>;
  try {
    body = BodySchema.parse(await req.json());
  } catch {
    return json({ error: "INVALID_BODY" }, 400);
  }

  if (env.STT_PROVIDER === "mock") {
    const res: SttTokenResponse = { provider: "mock" };
    return json(res);
  }

  // env parsing guarantees the secret exists when STT_PROVIDER=whisper
  const { token, expiresAt } = issueSttToken(env.STT_TOKEN_SECRET as string, body.sessionId, body.source, deps.now?.());
  const res: SttTokenResponse = { provider: "whisper", token, expiresAt, wsUrl: env.WHISPER_WS_URL };
  return json(res);
}
