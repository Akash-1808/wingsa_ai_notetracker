import type { Highlight, MeetingRecord, TranscriptLine } from "@/types/shared";

/** "12 min", "1 h 05 min", "under a minute". */
export function formatDuration(ms: number): string {
  const min = Math.round(ms / 60000);
  if (min < 1) return "under a minute";
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")} min`;
}

/** Fixed locale and zone so the server and any cache agree: "4 Dec 2026". */
export function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/** The last line that starts at or before `timestampMs` (a highlight points at the moment that just passed). */
export function lineAt(lines: readonly TranscriptLine[], timestampMs: number): TranscriptLine | null {
  let found: TranscriptLine | null = null;
  for (const l of lines) {
    if (l.startMs <= timestampMs) found = l;
    else break;
  }
  return found ?? lines[0] ?? null;
}

export interface HighlightView extends Highlight {
  lineId: string | null;
}

export function highlightViews(meeting: Pick<MeetingRecord, "highlights" | "transcript">): HighlightView[] {
  return [...meeting.highlights]
    .sort((a, b) => a.timestampMs - b.timestampMs)
    .map((h) => ({ ...h, lineId: lineAt(meeting.transcript, h.timestampMs)?.id ?? null }));
}

/** Line ids that exist in the transcript; a note pointing at a missing line renders as plain text, never a dead link. */
export function lineIdSet(lines: readonly TranscriptLine[]): Set<string> {
  return new Set(lines.map((l) => l.id));
}
