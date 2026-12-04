import "server-only";
import { createHmac } from "node:crypto";

// Short-lived token the browser presents to the stt-server (plan 5.6). Mirror of stt-server/app/auth.py:
//   payload = {"sid", "src", "exp"}           compact JSON, keys in that order
//   token   = b64url(payload) + "." + b64url(HMAC_SHA256(secret, b64url(payload)))
// src/fixtures/token-vector.json pins one token that both implementations must reproduce.

export const TOKEN_TTL_SEC = 60;

const b64url = (data: Buffer): string => data.toString("base64url"); // URL-safe, no padding

export function signToken(secret: string, sid: string, src: string, expSec: number): string {
  const payload = b64url(Buffer.from(JSON.stringify({ sid, src, exp: expSec }), "utf8"));
  const mac = createHmac("sha256", secret).update(payload, "ascii").digest();
  return `${payload}.${b64url(mac)}`;
}

/** A token for `sid`/`src` valid for TOKEN_TTL_SEC from `nowMs`. `expiresAt` is epoch ms (what SttTokenResponse carries). */
export function issueSttToken(
  secret: string,
  sid: string,
  src: string,
  nowMs: number = Date.now(),
): { token: string; expiresAt: number } {
  const expSec = Math.floor(nowMs / 1000) + TOKEN_TTL_SEC;
  return { token: signToken(secret, sid, src, expSec), expiresAt: expSec * 1000 };
}
