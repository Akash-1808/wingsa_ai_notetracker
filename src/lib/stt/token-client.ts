import { z } from "zod";
import { AppError } from "@/lib/errors";
import type { AudioSource, SttTokenResponse } from "@/types/shared";

const TokenResponseSchema = z.object({
  provider: z.enum(["mock", "whisper"]),
  token: z.string().optional(),
  expiresAt: z.number().optional(),
  wsUrl: z.string().optional(),
});

/** Asks our own server for a 60 s STT token. Any failure is STT_TOKEN_FAILED: the recording cannot start without it. */
export async function fetchSttToken(
  sessionId: string,
  source: AudioSource,
  fetchImpl: typeof fetch = fetch,
): Promise<SttTokenResponse> {
  let res: Response;
  try {
    res = await fetchImpl("/api/stt-token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, source }),
      cache: "no-store",
    });
  } catch (e) {
    throw new AppError("STT_TOKEN_FAILED", { cause: e });
  }
  if (!res.ok) throw new AppError("STT_TOKEN_FAILED");
  try {
    return TokenResponseSchema.parse(await res.json());
  } catch (e) {
    throw new AppError("STT_TOKEN_FAILED", { cause: e });
  }
}
