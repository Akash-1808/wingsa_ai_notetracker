import { z } from "zod";
import type { AppErrorCode } from "@/lib/errors";
import type { AudioSource, SttConnectOptions, SttResult } from "@/types/shared";

// Pure parser/serializer for the stt-server WebSocket protocol (plan 4.2). Mirror of stt-server/app/protocol.py.
// No sockets, no timers: everything here is unit tested.

export const SAMPLE_RATE = 16000;

export interface StartMessage {
  type: "start";
  token: string;
  sessionId: string;
  source: AudioSource;
  language: string | null;
  diarize: boolean;
  resume: boolean;
  sampleRate: 16000;
}

export function buildStart(opts: SttConnectOptions, token: string): string {
  const msg: StartMessage = {
    type: "start",
    token,
    sessionId: opts.sessionId,
    source: opts.source,
    language: opts.language,
    diarize: opts.diarize,
    resume: opts.resume,
    sampleRate: SAMPLE_RATE,
  };
  return JSON.stringify(msg);
}

export const FINISH_MESSAGE = JSON.stringify({ type: "finish" });
export const PING_MESSAGE = JSON.stringify({ type: "ping" });

export type ServerErrorCode = "AUTH_FAILED" | "BAD_MESSAGE" | "BUSY" | "INTERNAL";

export type ServerMessage =
  | { kind: "ready"; model: string; diarize: boolean }
  | { kind: "result"; result: SttResult }
  | { kind: "finished" }
  | { kind: "pong" }
  | { kind: "error"; code: ServerErrorCode; message: string };

const ReadySchema = z.object({ type: z.literal("ready"), model: z.string(), diarize: z.boolean() });
const ResultSchema = z.object({
  type: z.literal("result"),
  segmentId: z.string().min(1),
  isFinal: z.boolean(),
  text: z.string(),
  startSec: z.number().finite(),
  endSec: z.number().finite(),
  speaker: z.number().int().nonnegative().nullable().optional(),
});
const ErrorSchema = z.object({
  type: z.literal("error"),
  code: z.enum(["AUTH_FAILED", "BAD_MESSAGE", "BUSY", "INTERNAL"]),
  message: z.string().default(""),
});

/** Parses one text frame from the server. Returns null for anything we do not understand (it is ignored, not fatal). */
export function parseServerMessage(raw: string, source: AudioSource): ServerMessage | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  switch ((data as { type?: unknown }).type) {
    case "ready": {
      const r = ReadySchema.safeParse(data);
      return r.success ? { kind: "ready", model: r.data.model, diarize: r.data.diarize } : null;
    }
    case "result": {
      const r = ResultSchema.safeParse(data);
      if (!r.success) return null;
      const d = r.data;
      return {
        kind: "result",
        result: {
          source,
          segmentId: d.segmentId,
          text: d.text,
          isFinal: d.isFinal,
          startSec: d.startSec,
          endSec: d.endSec,
          speaker: d.isFinal ? (d.speaker ?? null) : null,
        },
      };
    }
    case "finished":
      return { kind: "finished" };
    case "pong":
      return { kind: "pong" };
    case "error": {
      const r = ErrorSchema.safeParse(data);
      return r.success ? { kind: "error", code: r.data.code, message: r.data.message } : null;
    }
    default:
      return null;
  }
}

/** Server error code to the app's error code (plan 5.7). */
export function mapServerError(code: ServerErrorCode): AppErrorCode {
  switch (code) {
    case "AUTH_FAILED":
      return "STT_TOKEN_FAILED";
    case "BUSY":
      return "STT_BUSY";
    default:
      return "STT_CONNECTION_LOST";
  }
}

/** WebSocket close codes the server uses, for when the close arrives without an `error` message first. */
export function mapCloseCode(code: number): AppErrorCode {
  if (code === 4401) return "STT_TOKEN_FAILED";
  if (code === 4503) return "STT_BUSY";
  return "STT_CONNECTION_LOST";
}
