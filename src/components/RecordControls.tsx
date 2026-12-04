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
          className="rounded-full bg-[#a34338] px-6 py-3 text-sm font-bold text-white transition-colors hover:bg-[#85362d]"
        >
          <i aria-hidden="true" className="ph ph-stop" /> Stop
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
        className="pill-button"
      >
        <i aria-hidden="true" className="ph ph-record" /> {state === "failed" ? "Try again" : "Record"}
      </button>
    );
  }
  if (state === "failed") {
    return (
      <button type="button" data-testid="start" onClick={onStart} className="pill-button">
        Try again
      </button>
    );
  }
  if (busy) return null;
  return null;
}
