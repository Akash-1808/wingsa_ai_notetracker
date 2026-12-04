import { formatClock } from "@/lib/notes/prompt";
import type { ConnectionState, RecorderState } from "@/lib/session/recorder";

const PILL: Record<ConnectionState, { text: string; cls: string }> = {
  idle: { text: "Not connected", cls: "bg-zinc-200 text-zinc-800" },
  connecting: { text: "Connecting…", cls: "bg-amber-100 text-amber-900" },
  live: { text: "Live", cls: "bg-emerald-100 text-emerald-900" },
  reconnecting: { text: "Reconnecting…", cls: "bg-amber-100 text-amber-900" },
  unavailable: { text: "Transcription unavailable", cls: "bg-rose-100 text-rose-900" },
};

const STAGE_TEXT: Partial<Record<RecorderState, string>> = {
  starting: "Starting…",
  finishing: "Finishing…",
  saving: "Saving transcript…",
  summarizing: "Generating notes…",
};

/** Red dot + elapsed time while recording, the connection pill, or what Stop is doing right now. */
export function StatusBanner({
  state,
  connection,
  elapsedMs,
}: {
  state: RecorderState;
  connection: ConnectionState;
  elapsedMs: number;
}) {
  const stage = STAGE_TEXT[state];
  return (
    <div className="flex flex-wrap items-center gap-3" data-testid="status" data-state={state}>
      {state === "recording" && (
        <span className="flex items-center gap-2 text-xl font-semibold tabular-nums">
          <span aria-hidden className="inline-block h-3.5 w-3.5 animate-pulse rounded-full bg-red-600" />
          <span className="sr-only">Recording</span>
          <span data-testid="elapsed">{formatClock(elapsedMs)}</span>
        </span>
      )}
      {(state === "recording" || state === "starting") && (
        <span
          data-testid="connection"
          data-connection={connection}
          className={`rounded-full px-3 py-1 text-base font-semibold ${PILL[connection].cls}`}
        >
          {PILL[connection].text}
        </span>
      )}
      {stage && state !== "starting" && (
        <span className="text-lg font-semibold text-zinc-800" role="status">
          {stage}
        </span>
      )}
    </div>
  );
}
