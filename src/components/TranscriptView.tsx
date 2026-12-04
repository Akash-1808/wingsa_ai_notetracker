"use client";

import { useEffect, useRef, useState } from "react";
import type { Highlight, TranscriptLine } from "@/types/shared";
import { lineAt } from "@/lib/notes/view";
import { TranscriptLineRow } from "./TranscriptLineRow";

const STICK_PX = 80; // closer than this to the bottom counts as "following the live edge"

export function TranscriptView({
  lines,
  onRename,
  emptyHint,
  highlights = [],
}: {
  lines: TranscriptLine[];
  onRename?: (key: string, name: string) => void;
  emptyHint?: string;
  highlights?: readonly Highlight[];
}) {
  const box = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  const [atBottom, setAtBottom] = useState(true);
  const highlightedIds = new Set(highlights.map((highlight) => lineAt(lines, highlight.timestampMs)?.id));

  // Follow new lines only while the reader is at the bottom; otherwise leave their scroll position alone.
  useEffect(() => {
    const el = box.current;
    if (el && stuck.current) el.scrollTop = el.scrollHeight;
  }, [lines]);

  const onScroll = () => {
    const el = box.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_PX;
    stuck.current = near;
    setAtBottom(near);
  };

  const jump = () => {
    const el = box.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    stuck.current = true;
    setAtBottom(true);
  };

  return (
    <div className="relative flex-1 min-h-0">
      <div
        ref={box}
        onScroll={onScroll}
        role="log"
        aria-live="polite"
        aria-label="Live transcript"
        data-testid="transcript"
        className="h-full overflow-y-auto px-5 py-4"
      >
        {lines.length === 0 ? (
          <p className="text-zinc-600">{emptyHint ?? "Waiting for speech…"}</p>
        ) : (
          <ul className="divide-y divide-zinc-100">
            {lines.map((l) => (
              <TranscriptLineRow key={l.id} line={l} onRename={onRename} highlighted={highlightedIds.has(l.id)} />
            ))}
          </ul>
        )}
      </div>
      {!atBottom && (
        <button
          type="button"
          onClick={jump}
          className="absolute bottom-4 right-6 rounded-full bg-zinc-900 px-4 py-2 text-base font-semibold text-white shadow-lg"
        >
          Jump to live
        </button>
      )}
    </div>
  );
}
