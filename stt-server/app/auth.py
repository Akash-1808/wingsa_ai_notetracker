"""Browser -> STT server authentication (plan section 5.6).

The Next.js server signs a short-lived token with the shared STT_TOKEN_SECRET; this module verifies it.

    payload = {"sid": sessionId, "src": source, "exp": epochSeconds}      (compact JSON, keys in that order)
    token   = b64url(payload_json) + "." + b64url(HMAC_SHA256(secret, b64url(payload_json)))

b64url is URL-safe base64 without padding. The signature covers the exact payload string that is sent, so only the
signing side's JSON formatting matters. src/fixtures/token-vector.json pins a known token that BOTH implementations
(this one and src/lib/stt/token.ts) must reproduce.
"""
from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import json
import time

CLOCK_SKEW_SEC = 5  # accept a token this long after its `exp`
MAX_LIFETIME_SEC = 300  # reject tokens that claim to live longer than this


class AuthError(Exception):
    """Token or origin rejected. The message is safe to send to the client (it never contains secrets)."""


def _b64e(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64d(text: str) -> bytes:
    try:
        return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))
    except (binascii.Error, ValueError) as e:
        raise AuthError("malformed token") from e


def _sign(secret: str, payload_b64: str) -> str:
    mac = hmac.new(secret.encode("utf-8"), payload_b64.encode("ascii"), hashlib.sha256).digest()
    return _b64e(mac)


def sign_token(secret: str, sid: str, src: str, exp: int) -> str:
    """Mirror of the TypeScript signer. Used by tests and scripts/smoke_stream.py."""
    payload = json.dumps({"sid": sid, "src": src, "exp": exp}, separators=(",", ":"))
    payload_b64 = _b64e(payload.encode("utf-8"))
    return f"{payload_b64}.{_sign(secret, payload_b64)}"


def verify_token(secret: str, token: str, sid: str, src: str, now: float | None = None) -> int:
    """Returns the token's `exp` if it is valid for this session id and source, else raises AuthError."""
    now = time.time() if now is None else now
    parts = token.split(".")
    if len(parts) != 2 or not all(parts):
        raise AuthError("malformed token")
    payload_b64, signature = parts

    expected = _sign(secret, payload_b64)
    if not hmac.compare_digest(signature.encode("ascii", "replace"), expected.encode("ascii")):
        raise AuthError("bad signature")

    try:
        payload = json.loads(_b64d(payload_b64))
    except (json.JSONDecodeError, UnicodeDecodeError) as e:
        raise AuthError("malformed token") from e
    if not isinstance(payload, dict):
        raise AuthError("malformed token")

    t_sid, t_src, exp = payload.get("sid"), payload.get("src"), payload.get("exp")
    if not isinstance(t_sid, str) or not isinstance(t_src, str) or isinstance(exp, bool) or not isinstance(exp, int):
        raise AuthError("malformed token")
    if exp < now - CLOCK_SKEW_SEC:
        raise AuthError("token expired")
    if exp > now + MAX_LIFETIME_SEC:
        raise AuthError("token lifetime too long")
    if t_sid != sid or t_src != src:
        raise AuthError("token does not match this session")
    return exp


def origin_allowed(origin: str | None, allowed: tuple[str, ...]) -> bool:
    """Browsers always send Origin on a WebSocket handshake; a missing one means a non-browser client, which we refuse."""
    if not origin:
        return False
    return origin.rstrip("/") in allowed
