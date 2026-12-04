"use client";

import { HighlightButton } from "./HighlightButton";
import type { RecorderState } from "@/lib/session/recorder";

/** Start (only when it needs a click), Stop, and Highlight. Stop is the one big button while recording. */
export function RecordControls({
  state,
  highlightCount,
  needsStartClick,
  onStart,
  onStop,
  onHighlight,
}: {
  state: RecorderState;
  highlightCount: number;
  needsStartClick: boolean;
  onStart: () => void;
  onStop: () => void;
  onHighlight: () => void;
}) {
  const busy = state === "finishing" || state === "saving" || state === "summarizing" || state === "starting";
  if (state === "recording") {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          data-testid="stop"
          onClick={onStop}
          className="rounded-lg bg-red-600 px-8 py-3 text-xl font-bold text-white hover:bg-red-700"
        >
          ■ Stop
        </button>
        <HighlightButton count={highlightCount} onHighlight={onHighlight} />
      </div>
    );
  }
  if ((state === "idle" || state === "failed") && needsStartClick) {
    return (
      <button
        type="button"
        data-testid="start"
        onClick={onStart}
        className="rounded-lg bg-red-600 px-8 py-3 text-xl font-bold text-white hover:bg-red-700"
      >
        ● {state === "failed" ? "Try again" : "Record"}
      </button>
    );
  }
  if (state === "failed") {
    return (
      <button type="button" data-testid="start" onClick={onStart} className="rounded-lg bg-zinc-900 px-6 py-3 text-lg font-bold text-white">
        Try again
      </button>
    );
  }
  if (busy) return null;
  return null;
}
