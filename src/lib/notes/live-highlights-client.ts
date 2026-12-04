import { z } from "zod";
import { HighlightSchema } from "@/types/schemas";
import type { Highlight, TranscriptLine } from "@/types/shared";

export type LiveHighlightsState = "waiting" | "updating" | "ready" | "disabled" | "error";
const ResponseSchema = z.object({ enabled: z.boolean(), highlights: z.array(HighlightSchema).max(8) });

export function startLiveHighlights(options: {
  getLines: () => readonly TranscriptLine[];
  onHighlights: (highlights: Highlight[]) => Promise<void>;
  onState: (state: LiveHighlightsState) => void;
  fetch: typeof fetch;
}, intervalMs = 60_000): () => void {
  let stopped = false;
  let lastSignature = "";
  let controller: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout>;

  const schedule = () => { timer = setTimeout(() => void poll(), intervalMs); };
  const poll = async () => {
    const allLines = options.getLines().filter((line) => line.isFinal);
    const signature = JSON.stringify([allLines.length, allLines.at(-1)?.id, allLines.at(-1)?.text]);
    if (allLines.length < 3 || signature === lastSignature) {
      if (!stopped) schedule();
      return;
    }
    const lines = allLines.slice(-100);
    controller = new AbortController();
    const timeout = setTimeout(() => controller?.abort(), 25_000);
    options.onState("updating");
    try {
      const response = await options.fetch("/api/highlights", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transcript: lines }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const result = ResponseSchema.parse(await response.json());
      if (stopped) return;
      if (!result.enabled) {
        stopped = true;
        options.onState("disabled");
        return;
      }
      if (result.highlights.some((h) => !h.id.startsWith("ai-") || !lines.some((line) => line.startMs === h.timestampMs))) {
        throw new Error("Invalid highlight reference");
      }
      await options.onHighlights(result.highlights);
      if (!stopped) {
        lastSignature = signature;
        options.onState("ready");
      }
    } catch {
      if (!stopped) options.onState("error");
    } finally {
      clearTimeout(timeout);
      if (!stopped) schedule();
    }
  };
  options.onState("waiting");
  schedule();
  return () => {
    stopped = true;
    clearTimeout(timer);
    controller?.abort();
  };
}
