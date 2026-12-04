import { getEnv } from "@/lib/env";
import { createNotesLlm } from "@/lib/notes/factory";
import { summarize, type SummarizeResult } from "@/lib/notes/summarize";
import { isMeetingId } from "@/lib/storage/ids";
import { getStore } from "@/lib/storage/store";

// Writes the notes for a saved meeting. Safe to call twice: a meeting that is already `ready` is returned as is, and
// two calls at the same moment share one LLM run.
export const dynamic = "force-dynamic";

// One run per meeting at a time, within this process.
const inflight = new Map<string, Promise<SummarizeResult>>();

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

const view = (r: SummarizeResult) => ({
  status: r.status,
  notes: r.notes,
  notesError: r.notesError,
  highlights: r.highlights,
  summarizeMs: r.timings.summarizeMs ?? null,
});

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await ctx.params;
  if (!isMeetingId(id)) return json({ error: "NOT_FOUND" }, 404);

  let env;
  try {
    env = getEnv();
  } catch {
    return json({ error: "SERVER_MISCONFIGURED" }, 500);
  }

  const store = await getStore(env);
  const record = await store.get(id);
  if (!record) return json({ error: "NOT_FOUND" }, 404);
  if (record.status === "ready") return json(view(record));

  let run = inflight.get(id);
  if (!run) {
    run = summarize(record, createNotesLlm(env), {
      // Log that an attempt failed, never the transcript or the key.
      onAttemptFailed: (attempt, e) =>
        console.error(`[notes] attempt ${attempt} failed for ${id}: ${e instanceof Error ? e.message : "unknown error"}`),
    })
      .then(async (result) => {
        await store.update(id, result);
        return result;
      })
      .finally(() => inflight.delete(id));
    inflight.set(id, run);
  }
  try {
    return json(view(await run));
  } catch {
    return json({ error: "SAVE_FAILED" }, 500);
  }
}
