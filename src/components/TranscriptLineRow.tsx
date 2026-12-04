import { memo } from "react";
import { formatClock } from "@/lib/notes/prompt";
import type { TranscriptLine } from "@/types/shared";
import { SpeakerName } from "./SpeakerName";

/** One transcript line. Interim text is grey italic; the same row turns black when the final arrives. */
export const TranscriptLineRow = memo(function TranscriptLineRow({
  line,
  onRename,
  highlighted,
}: {
  line: TranscriptLine;
  onRename?: (key: string, name: string) => void;
  highlighted?: boolean;
}) {
  return (
    <li
      id={`line-${line.id}`}
      data-testid="transcript-line"
      data-final={line.isFinal}
      className={`flex flex-wrap items-baseline gap-x-3 gap-y-1 py-3 text-base target:bg-yellow-100 ${highlighted ? "rounded bg-[#f0f5dd] px-2" : ""}`}
    >
      <span className="w-14 shrink-0 font-mono text-sm text-zinc-600 tabular-nums">[{formatClock(line.startMs)}]</span>
      <span className="shrink-0">
        <SpeakerName speakerKey={line.speakerKey} name={line.speaker} onRename={onRename} />
      </span>
      <span className={line.isFinal ? "text-zinc-950" : "text-zinc-500 italic"}>{line.text}</span>
    </li>
  );
});
