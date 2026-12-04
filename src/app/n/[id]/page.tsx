import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getEnv } from "@/lib/env";
import { getStore } from "@/lib/storage/store";
import { formatClock } from "@/lib/notes/prompt";
import { formatDate, formatDuration, highlightViews, lineIdSet } from "@/lib/notes/view";
import { speakerColor } from "@/lib/speaker-color";
import { CopyLinkButton } from "@/components/notes/CopyLinkButton";
import type { MeetingRecord } from "@/types/shared";

// Read-only notes. Server-rendered, no forms, complete without JavaScript. The id is the only access control.
export const dynamic = "force-dynamic";

async function load(id: string): Promise<MeetingRecord | null> {
  return (await getStore(getEnv())).get(id);
}

export async function generateMetadata({ params }: PageProps<"/n/[id]">): Promise<Metadata> {
  const { id } = await params;
  const m = await load(id).catch(() => null);
  return {
    title: m ? `${m.title} – Meeting Notes` : "Meeting Notes",
    robots: { index: false, follow: false },
  };
}

function TimeLink({ lineId, ms, known }: { lineId: string; ms: number; known: boolean }) {
  const label = `[${formatClock(ms)}]`;
  if (!known) return <span className="font-mono text-sm tabular-nums text-zinc-600">{label}</span>;
  return (
    <a
      href={`#line-${lineId}`}
      className="font-mono text-sm tabular-nums text-blue-800 underline"
      aria-label={`Jump to ${formatClock(ms)} in the transcript`}
    >
      {label}
    </a>
  );
}

export default async function NotesPage({ params }: PageProps<"/n/[id]">) {
  const { id } = await params;
  const meeting = await load(id);
  if (!meeting) notFound();

  const { notes, transcript, speakers } = meeting;
  const known = lineIdSet(transcript);
  const highlights = highlightViews(meeting);
  const pending = meeting.status === "pending";

  return (
    <>
      {pending && <meta httpEquiv="refresh" content="2" />}
      <main className="mx-auto w-full max-w-3xl px-4 py-6 text-lg leading-relaxed text-zinc-950">
        <header className="mb-6 border-b border-zinc-300 pb-4">
          <h1 className="text-3xl font-bold tracking-tight">{meeting.title}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-2 text-base text-zinc-700">
            <span>{formatDate(meeting.createdAt)}</span>
            <span>{formatDuration(meeting.durationMs)}</span>
            {Object.keys(speakers).length > 0 && <span>{Object.values(speakers).join(", ")}</span>}
            <CopyLinkButton />
          </p>
        </header>

        {pending && (
          <p role="status" data-testid="pending" className="mb-6 rounded-lg border border-amber-400 bg-amber-50 px-4 py-3 font-semibold">
            Generating notes… this page refreshes by itself.
          </p>
        )}

        {meeting.status === "transcript_only" && (
          <p role="status" data-testid="transcript-only" className="mb-6 rounded-lg border border-amber-400 bg-amber-50 px-4 py-3">
            {meeting.notesError ?? "We couldn't generate notes for this meeting. The full transcript is below."}
          </p>
        )}

        {notes && (
          <>
            <section aria-labelledby="summary" className="mb-8">
              <h2 id="summary" className="mb-2 text-2xl font-bold">
                Summary
              </h2>
              <p>{notes.summary}</p>
            </section>

            <section aria-labelledby="decisions" className="mb-8">
              <h2 id="decisions" className="mb-2 text-2xl font-bold">
                Decisions
              </h2>
              {notes.decisions.length === 0 ? (
                <p className="text-zinc-700">No decisions were recorded.</p>
              ) : (
                <ul className="flex flex-col gap-3">
                  {notes.decisions.map((d, i) => (
                    <li key={i} className="flex flex-wrap items-baseline gap-x-3">
                      <TimeLink lineId={d.lineId} ms={d.timestampMs} known={known.has(d.lineId)} />
                      <span className="min-w-0 flex-1 basis-60">{d.text}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section aria-labelledby="actions" className="mb-8">
              <h2 id="actions" className="mb-2 text-2xl font-bold">
                Action items
              </h2>
              {notes.actionItems.length === 0 ? (
                <p className="text-zinc-700">No action items were recorded.</p>
              ) : (
                <ul className="flex flex-col gap-3">
                  {notes.actionItems.map((a, i) => (
                    <li key={i} className="rounded-lg border border-zinc-300 px-4 py-3">
                      <p className="font-semibold">{a.task}</p>
                      <p className="mt-1 flex flex-wrap items-baseline gap-x-4 text-base text-zinc-800">
                        <span>
                          <span className="text-zinc-600">Owner:</span> {a.owner ?? "Unassigned"}
                        </span>
                        <span>
                          <span className="text-zinc-600">Due:</span> {a.due ?? "No date"}
                        </span>
                        <TimeLink lineId={a.lineId} ms={a.timestampMs} known={known.has(a.lineId)} />
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}

        {highlights.length > 0 && (
          <section aria-labelledby="highlights" className="mb-8">
            <h2 id="highlights" className="mb-2 text-2xl font-bold">
              Highlights
            </h2>
            <ul className="flex flex-col gap-2">
              {highlights.map((h) => (
                <li key={h.id} className="flex items-baseline gap-3">
                  <span aria-hidden>★</span>
                  {h.lineId ? (
                    <TimeLink lineId={h.lineId} ms={h.timestampMs} known />
                  ) : (
                    <span className="font-mono text-sm">[{formatClock(h.timestampMs)}]</span>
                  )}
                  {h.label && <span>{h.label}</span>}
                </li>
              ))}
            </ul>
          </section>
        )}

        <section aria-labelledby="transcript">
          <h2 id="transcript" className="mb-2 text-2xl font-bold">
            Full transcript
          </h2>
          {transcript.length === 0 ? (
            <p className="text-zinc-700">No speech was captured.</p>
          ) : (
            <ol className="divide-y divide-zinc-100">
              {transcript.map((l) => (
                <li
                  key={l.id}
                  id={`line-${l.id}`}
                  className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2 scroll-mt-4 target:bg-yellow-100 target:outline-2 target:outline-yellow-400"
                >
                  <span className="w-14 shrink-0 font-mono text-sm tabular-nums text-zinc-600">[{formatClock(l.startMs)}]</span>
                  <span className={`shrink-0 rounded-full border px-2.5 py-0.5 text-base font-semibold ${speakerColor(l.speakerKey)}`}>
                    {l.speaker}
                  </span>
                  <span className="min-w-0 flex-1 basis-60">{l.text}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </main>
    </>
  );
}
