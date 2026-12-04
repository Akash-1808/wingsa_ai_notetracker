import { z } from "zod";
import { getEnv } from "@/lib/env";
import { getStore } from "@/lib/storage/store";
import { newMeetingId } from "@/lib/storage/ids";
import { HighlightSchema, SpeakerMapSchema, TranscriptLineSchema } from "@/types/schemas";
import type { MeetingRecord } from "@/types/shared";

// Saves a finished transcript and returns the shareable link. The id is the only access control: unguessable, no login.
export const dynamic = "force-dynamic";

export const MAX_BODY_BYTES = 2 * 1024 * 1024;
export const MAX_LINES = 5000;

const BodySchema = z.object({
  title: z.string().max(200).optional(),
  durationMs: z.number().nonnegative().max(24 * 60 * 60 * 1000),
  // finals only: a grey interim line is never part of a saved meeting
  transcript: z.array(TranscriptLineSchema.extend({ isFinal: z.literal(true) })).max(MAX_LINES),
  speakers: SpeakerMapSchema,
  highlights: z.array(HighlightSchema).max(1000),
});

function json(body: unknown, status: number): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: Request): Promise<Response> {
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY_BYTES) return json({ error: "TOO_LARGE" }, 413);

  const raw = await req.text();
  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) return json({ error: "TOO_LARGE" }, 413);

  let body: z.infer<typeof BodySchema>;
  try {
    body = BodySchema.parse(JSON.parse(raw));
  } catch {
    return json({ error: "INVALID_BODY" }, 400);
  }

  let env;
  try {
    env = getEnv();
  } catch {
    return json({ error: "SERVER_MISCONFIGURED" }, 500);
  }

  const now = new Date();
  const record: MeetingRecord = {
    id: newMeetingId(),
    createdAt: now.toISOString(),
    title: body.title?.trim() || `Meeting on ${now.toISOString().slice(0, 10)}`,
    durationMs: body.durationMs,
    transcript: body.transcript,
    speakers: body.speakers,
    highlights: body.highlights,
    status: "pending",
    notes: null,
    notesError: null,
    timings: {},
  };

  try {
    await (await getStore(env)).create(record);
  } catch {
    return json({ error: "SAVE_FAILED" }, 500);
  }
  const base = env.PUBLIC_BASE_URL.replace(/\/+$/, "");
  return json({ id: record.id, url: `${base}/n/${record.id}` }, 201);
}
