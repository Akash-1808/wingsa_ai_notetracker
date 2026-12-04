"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { useRecordingSession } from "@/hooks/useRecordingSession";
import { checkBrowserSupport } from "@/lib/browser-support";
import type { AudioSource } from "@/types/shared";
import { StatusBanner } from "@/components/StatusBanner";
import { ErrorBanner } from "@/components/ErrorBanner";
import { TranscriptView } from "@/components/TranscriptView";
import { NotesLinkCard } from "@/components/NotesLinkCard";
import { RecordControls } from "@/components/RecordControls";
import { ResumeDialog } from "@/components/ResumeDialog";
import { LagBadge } from "@/components/LagBadge";

export function RecordView({ sources, debug }: { sources: AudioSource[] | "replay"; debug: boolean }) {
  const api = useRecordingSession();
  const { snapshot, saved, savedChecked } = api;
  const { state } = snapshot;

  // Tab capture (getDisplayMedia) needs a click on this page; the microphone and the sample replay do not.
  const needsStartClick = sources !== "replay" && sources.includes("tab");
  const autoStarted = useRef(false);

  useEffect(() => {
    if (autoStarted.current || needsStartClick || !savedChecked || saved) return;
    autoStarted.current = true;
    void api.start({ sources, language: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsStartClick, savedChecked, saved, sources]);

  const start = () => {
    autoStarted.current = true;
    void api.start({ sources, language: null });
  };

  const support = checkBrowserSupport({ needsTab: sources !== "replay" && sources.includes("tab") });
  const unsupported = sources !== "replay" && !support.supported;
  const working = state === "finishing" || state === "saving" || state === "summarizing";
  const finished = state === "done" || (snapshot.link !== null && snapshot.retryStage !== null);

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-5 px-4 py-6 text-lg text-zinc-950">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/" className="text-base font-semibold text-zinc-700 underline">
          ← Meeting Notes
        </Link>
        <StatusBanner state={state} connection={snapshot.connection} elapsedMs={api.elapsedMs} />
        {debug && <LagBadge lag={snapshot.lag} />}
      </header>

      {unsupported && (
        <div role="alert" className="rounded-lg border border-rose-400 bg-rose-50 px-4 py-3" data-testid="unsupported">
          {support.reasons.map((r) => (
            <p key={r}>{r}</p>
          ))}
        </div>
      )}

      <ErrorBanner
        errors={snapshot.errors}
        onDismiss={api.dismissError}
        onRetry={snapshot.retryStage ? () => void api.retry() : undefined}
        retryLabel={snapshot.retryStage === "summarize" ? "Write notes again" : "Try saving again"}
      />

      {!unsupported && (
        <RecordControls
          state={state}
          highlightCount={snapshot.highlights.length}
          needsStartClick={needsStartClick}
          onStart={start}
          onStop={() => void api.stop()}
          onHighlight={() => api.highlight()}
        />
      )}

      {snapshot.link && <NotesLinkCard link={snapshot.link} />}

      {state === "recording" && needsStartClick === false && sources === "replay" && (
        <p className="text-base text-zinc-700">
          Playing the sample recording{snapshot.replayEnded ? " (finished: press Stop to get the notes)" : ""}.
        </p>
      )}

      {(state === "idle" || state === "failed") && !snapshot.link && snapshot.lines.length === 0 && needsStartClick && !unsupported && (
        <p className="text-base text-zinc-700">
          Press Record, then choose the browser tab to share and tick “Share tab audio”.
        </p>
      )}

      {(snapshot.lines.length > 0 || state === "recording") && (
        <div className="h-[55vh] min-h-64 flex flex-col">
          <TranscriptView lines={snapshot.lines} onRename={state === "recording" ? api.rename : undefined} />
        </div>
      )}

      {working && <p className="text-base text-zinc-700">Keep this tab open until the link appears.</p>}
      {finished && state === "done" && (
        <Link href="/" className="font-semibold underline">
          Record another meeting
        </Link>
      )}

      {saved && (
        <ResumeDialog session={saved} busy={state !== "idle"} onResume={() => {
            autoStarted.current = true; // resuming notes is not a new recording
            void api.resumeSaved();
          }} onDiscard={() => void api.discardSaved()} />
      )}
    </main>
  );
}
