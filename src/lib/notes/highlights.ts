import "server-only";
import { createHash } from "node:crypto";
import type { Highlight, TranscriptLine } from "@/types/shared";
import { NotesAttemptError } from "./llm";
import type { LlmHighlights } from "./schema";

export function mapHighlights(items: LlmHighlights["highlights"], lines: readonly TranscriptLine[]): Highlight[] {
  if (items.some((item) => item.line < 1 || item.line > lines.length)) {
    throw new NotesAttemptError("The highlights cited a line that is not in the transcript");
  }
  return [...new Map(items.map((item) => {
    const line = lines[item.line - 1];
    const id = `ai-${createHash("sha256").update(line.id).digest("hex").slice(0, 20)}`;
    return [id, { id, timestampMs: line.startMs, label: item.label.trim() }];
  })).values()];
}

export function mergeHighlights(existing: readonly Highlight[], generated: readonly Highlight[]): Highlight[] {
  return [...new Map([...existing, ...generated].map((item) => [item.id, item])).values()]
    .sort((a, b) => a.timestampMs - b.timestampMs);
}
