import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import vector from "@/fixtures/token-vector.json";
import { resetEnvCache } from "@/lib/env";
import { createRateLimiter } from "@/lib/stt/rate-limit";
import { issueSttToken, signToken, TOKEN_TTL_SEC } from "@/lib/stt/token";
import { handleSttToken } from "@/lib/stt/token-route";

const SECRET = "route-test-secret-0123456789-0123456789";

describe("signToken", () => {
  it("reproduces the vector shared with the Python server", () => {
    expect(signToken(vector.secret, vector.sid, vector.src, vector.exp)).toBe(vector.token);
  });

  it("signs the payload exactly as sent (b64url, no padding, two parts)", () => {
    const t = signToken(SECRET, "a", "tab", 100);
    const [payload, sig] = t.split(".");
    expect(t.split(".")).toHaveLength(2);
    expect(JSON.parse(Buffer.from(payload, "base64url").toString())).toEqual({ sid: "a", src: "tab", exp: 100 });
    expect(`${payload}${sig}`).not.toMatch(/[+/=]/);
  });

  it("changes with the secret", () => {
    expect(signToken("x".repeat(40), "a", "mic", 1)).not.toBe(signToken("y".repeat(40), "a", "mic", 1));
  });
});

describe("issueSttToken", () => {
  it("expires 60 seconds after issue", () => {
    const now = 1_800_000_000_000;
    const { token, expiresAt } = issueSttToken(SECRET, "s", "mic", now);
    expect(expiresAt).toBe(now + TOKEN_TTL_SEC * 1000);
    const payload = JSON.parse(Buffer.from(token.split(".")[0], "base64url").toString());
    expect(payload.exp).toBe(now / 1000 + 60);
  });
});

describe("rate limiter", () => {
  it("allows `limit` calls per window, then refuses, then resets", () => {
    const l = createRateLimiter(3, 1000);
    expect([1, 2, 3, 4].map(() => l.hit("a", 0))).toEqual([true, true, true, false]);
    expect(l.hit("b", 0)).toBe(true); // other clients are independent
    expect(l.hit("a", 1000)).toBe(true);
  });
});

describe("POST /api/stt-token", () => {
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    new Request("http://localhost:3000/api/stt-token", {
      method: "POST",
      headers: { "content-type": "application/json", host: "localhost:3000", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });

  beforeEach(() => resetEnvCache());
  afterEach(() => {
    vi.unstubAllEnvs();
    resetEnvCache();
  });

  const whisperEnv = () => {
    vi.stubEnv("STT_PROVIDER", "whisper");
    vi.stubEnv("STT_TOKEN_SECRET", SECRET);
    vi.stubEnv("WHISPER_WS_URL", "wss://stt.example.com/ws");
  };

  it("mock mode returns just the provider name", async () => {
    vi.stubEnv("STT_PROVIDER", "mock");
    const res = await handleSttToken(post({ sessionId: "x", source: "mic" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ provider: "mock" });
  });

  it("whisper mode returns a verifiable token and the ws url, never the secret", async () => {
    whisperEnv();
    const res = await handleSttToken(post({ sessionId: "sess-9", source: "tab" }), { now: () => 1_800_000_000_000 });
    const text = await res.text();
    const body = JSON.parse(text);
    expect(body).toMatchObject({ provider: "whisper", wsUrl: "wss://stt.example.com/ws", expiresAt: 1_800_000_060_000 });
    expect(body.token).toBe(signToken(SECRET, "sess-9", "tab", 1_800_000_060));
    expect(text).not.toContain(SECRET);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it.each([
    ["not json", "nope"],
    ["missing session", { source: "mic" }],
    ["bad source", { sessionId: "x", source: "phone" }],
    ["empty session", { sessionId: "", source: "mic" }],
    ["long session", { sessionId: "x".repeat(65), source: "mic" }],
  ])("400 for %s", async (_n, body) => {
    vi.stubEnv("STT_PROVIDER", "mock");
    expect((await handleSttToken(post(body))).status).toBe(400);
  });

  it("403 for a foreign Origin, ok for our own and for none", async () => {
    vi.stubEnv("STT_PROVIDER", "mock");
    const ok = { sessionId: "x", source: "mic" };
    expect((await handleSttToken(post(ok, { origin: "https://evil.example" }))).status).toBe(403);
    expect((await handleSttToken(post(ok, { origin: "http://localhost:3000" }))).status).toBe(200);
    expect((await handleSttToken(post(ok))).status).toBe(200);
  });

  it("429 after the limit", async () => {
    vi.stubEnv("STT_PROVIDER", "mock");
    const limiter = createRateLimiter(2, 60_000);
    const call = () => handleSttToken(post({ sessionId: "x", source: "mic" }), { limiter, now: () => 5 });
    expect([(await call()).status, (await call()).status, (await call()).status]).toEqual([200, 200, 429]);
  });

  it("500 without leaking values when the server is misconfigured", async () => {
    vi.stubEnv("STT_PROVIDER", "whisper");
    vi.stubEnv("STT_TOKEN_SECRET", "short");
    const res = await handleSttToken(post({ sessionId: "x", source: "mic" }));
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("short");
  });
});
