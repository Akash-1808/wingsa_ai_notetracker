"use client";

import { formatClock } from "@/lib/notes/prompt";
import type { SessionRow } from "@/lib/transcript/persist";

/** Offered when the browser still holds a recording that never produced notes (crash, closed tab, failed upload). */
export function ResumeDialog({
  session,
  onResume,
  onDiscard,
  busy,
}: {
  session: SessionRow;
  onResume: () => void;
  onDiscard: () => void;
  busy?: boolean;
}) {
  return (
    <div className="fixed inset-0 z-10 flex items-center justify-center bg-black/50 p-4" data-testid="resume-dialog">
      <div role="dialog" aria-modal="true" aria-labelledby="resume-title" className="w-full max-w-md rounded-xl bg-white p-6 shadow-2xl">
        <h2 id="resume-title" className="text-xl font-bold text-zinc-950">
          You have an unfinished recording
        </h2>
        <p className="mt-2 text-zinc-800">
          From {new Date(session.startedAt).toLocaleString()}
          {session.durationMs ? `, ${formatClock(session.durationMs)} long` : ""}. Its transcript is saved in this browser.
        </p>
        <div className="mt-5 flex flex-col gap-3 sm:flex-row">
          <button
            type="button"
            disabled={busy}
            onClick={onResume}
            className="flex-1 rounded-lg bg-zinc-900 px-4 py-3 font-semibold text-white disabled:opacity-50"
          >
            Generate notes from saved transcript
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onDiscard}
            className="rounded-lg border-2 border-zinc-900 px-4 py-3 font-semibold text-zinc-900 disabled:opacity-50"
          >
            Discard
          </button>
        </div>
      </div>
    </div>
  );
}
