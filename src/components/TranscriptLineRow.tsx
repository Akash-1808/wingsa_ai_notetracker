import { memo } from "react";
import { formatClock } from "@/lib/notes/prompt";
import type { TranscriptLine } from "@/types/shared";
import { SpeakerName } from "./SpeakerName";

/** One transcript line. Interim text is grey italic; the same row turns black when the final arrives. */
export const TranscriptLineRow = memo(function TranscriptLineRow({
  line,
  onRename,
}: {
  line: TranscriptLine;
  onRename?: (key: string, name: string) => void;
}) {
  return (
    <li
      id={`line-${line.id}`}
      data-testid="transcript-line"
      data-final={line.isFinal}
      className="flex items-baseline gap-3 py-1.5 target:bg-yellow-100"
    >
      <span className="w-14 shrink-0 font-mono text-sm text-zinc-600 tabular-nums">[{formatClock(line.startMs)}]</span>
      <span className="shrink-0">
        <SpeakerName speakerKey={line.speakerKey} name={line.speaker} onRename={onRename} />
      </span>
      <span className={line.isFinal ? "text-zinc-950" : "text-zinc-500 italic"}>{line.text}</span>
    </li>
  );
});
