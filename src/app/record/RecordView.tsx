"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { useRecordingSession } from "@/hooks/useRecordingSession";
import { useBrowserSupport } from "@/hooks/useBrowserSupport";
import type { AudioSource } from "@/types/shared";
import { StatusBanner } from "@/components/StatusBanner";
import { ErrorBanner } from "@/components/ErrorBanner";
import { TranscriptView } from "@/components/TranscriptView";
import { NotesLinkCard } from "@/components/NotesLinkCard";
import { RecordControls } from "@/components/RecordControls";
import { ResumeDialog } from "@/components/ResumeDialog";
import { LagBadge } from "@/components/LagBadge";
import { Brand } from "@/components/Brand";
import { formatClock } from "@/lib/notes/prompt";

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

  const support = useBrowserSupport(sources !== "replay" && sources.includes("tab"));
  const unsupported = sources !== "replay" && support !== null && !support.supported;
  const working = state === "finishing" || state === "saving" || state === "summarizing";
  const finished = state === "done" || (snapshot.link !== null && snapshot.retryStage !== null);

  return (
    <main className="workspace flex flex-1 flex-col">
      <header className="workspace-header">
        <div className="flex flex-wrap items-center gap-6"><Brand /><span className="hidden h-6 w-px bg-[#dedfd5] sm:block" /><span className="text-sm font-semibold">Meeting recording</span></div>
        <StatusBanner state={state} connection={snapshot.connection} elapsedMs={api.elapsedMs} />
        {debug && <LagBadge lag={snapshot.lag} />}
      </header>

      <div className="workspace-body">
      <div className="flex min-w-0 flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div><p className="eyebrow text-[#85887d]">Your workspace</p><h1 className="serif mt-2 text-4xl sm:text-5xl">Meeting recording</h1><p className="mt-2 text-sm text-[#777a70]">Capture the conversation. We&apos;ll keep the details.</p></div>
        {!unsupported && (sources === "replay" || support !== null) && (
          <RecordControls
            state={state}
            highlightCount={snapshot.highlights.filter((h) => !h.id.startsWith("ai-")).length}
            needsStartClick={needsStartClick}
            onStart={start}
            onStop={() => void api.stop()}
            onHighlight={() => api.highlight()}
          />
        )}
      </div>
      {unsupported && support && (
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

      <div className="workspace-panel flex h-[55vh] min-h-80 flex-col overflow-hidden">
        <div className="flex items-center justify-between border-b border-[#eeeee7] px-5 py-4"><div><h2 className="font-semibold">Live transcript</h2><p className="mt-1 text-xs text-[#8a8c82]">Select a speaker name to rename them</p></div><span className="text-xs text-[#8a8c82]">{snapshot.lines.length} lines</span></div>
        <TranscriptView lines={snapshot.lines} highlights={snapshot.highlights} onRename={state === "recording" ? api.rename : undefined} />
      </div>

      {working && <p className="text-base text-zinc-700">Keep this tab open until the link appears.</p>}
      {finished && state === "done" && (
        <Link href="/#start" className="text-link">
          Record another meeting
        </Link>
      )}
      </div>
      <aside className="workspace-panel workspace-sidebar" aria-label="Meeting information">
        <section><h3>Meeting information</h3><p className="font-semibold">Meeting recording</p><p className="text-[#777a70]">{sources === "replay" ? "Sample recording" : sources.includes("tab") ? (sources.includes("mic") ? "Microphone + browser tab" : "Browser tab") : "Microphone"}</p>{state === "recording" && <p className="text-[#777a70]">Duration &nbsp; {formatClock(api.elapsedMs)}</p>}</section>
        <section><h3>Participants</h3>{Object.values(snapshot.speakers).length ? Object.values(snapshot.speakers).map((name, i) => <p key={i}>{name}</p>) : <p className="text-[#8a8c82]">Speakers will appear here as they talk.</p>}</section>
        <section>
          <h3>Highlighted moments</h3>
          {state === "recording" && <p role="status" className="text-[#777a70]">{
            api.liveHighlights === "error" ? "AI highlights unavailable. Retrying in a minute; manual highlights still work." :
            api.liveHighlights === "disabled" ? "Enable Gemini on the server for AI highlights." :
            api.liveHighlights === "updating" ? "Finding important moments..." :
            "AI highlights check new speech about once a minute."
          }</p>}
          {snapshot.highlights.length ? snapshot.highlights.map((highlight) => <p key={highlight.id}><i aria-hidden="true" className="ph ph-star text-[#769d32]" /> &nbsp; {formatClock(highlight.timestampMs)}{highlight.id.startsWith("ai-") ? " · AI" : ""}{highlight.label ? ` · ${highlight.label}` : ""}</p>) : <p className="text-[#8a8c82]">Mark important moments while recording.</p>}
        </section>
      </aside>
      </div>

      {saved && (
        <ResumeDialog session={saved} busy={state !== "idle"} onResume={() => {
            autoStarted.current = true; // resuming notes is not a new recording
            void api.resumeSaved();
          }} onDiscard={() => void api.discardSaved()} />
      )}
    </main>
  );
}
