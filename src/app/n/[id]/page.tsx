import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getEnv } from "@/lib/env";
import { getStore } from "@/lib/storage/store";
import { formatClock } from "@/lib/notes/prompt";
import { formatDate, formatDuration, highlightViews, lineIdSet } from "@/lib/notes/view";
import { speakerColor } from "@/lib/speaker-color";
import { CopyLinkButton } from "@/components/notes/CopyLinkButton";
import { Brand } from "@/components/Brand";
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
    title: m ? `${m.title} – Venxa` : "Venxa",
    robots: { index: false, follow: false },
  };
}

function TimeLink({ lineId, ms, known }: { lineId: string; ms: number; known: boolean }) {
  const label = `[${formatClock(ms)}]`;
  if (!known) return <span className="font-mono text-sm tabular-nums text-zinc-600">{label}</span>;
  return (
    <a
      href={`#line-${lineId}`}
      className="font-mono text-sm tabular-nums text-[#587829] underline underline-offset-4"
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
      <main className="notes-document mx-auto w-full max-w-4xl px-5 pb-20 text-base leading-relaxed text-[#20211e]">
        <div className="flex items-center justify-between border-b border-[#dedfd5] py-5"><Brand /><CopyLinkButton /></div>
        <header className="mb-10 border-b border-[#dedfd5] py-10 sm:py-14">
          <p className="eyebrow mb-4 text-[#83877b]">Meeting notes</p>
          <h1 className="serif text-5xl sm:text-6xl">{meeting.title}</h1>
          <p className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-[#6d7067]">
            <span>{formatDate(meeting.createdAt)}</span>
            <span>{formatDuration(meeting.durationMs)}</span>
            {Object.keys(speakers).length > 0 && <span>{Object.values(speakers).join(", ")}</span>}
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
            <section aria-labelledby="summary" className="mb-10">
              <h2 id="summary" className="mb-4 text-3xl">
                Summary
              </h2>
              <p className="max-w-3xl text-lg leading-8 text-[#4f534b]">{notes.summary}</p>
            </section>

            <section aria-labelledby="decisions" className="mb-10 border-t border-[#dedfd5] pt-8">
              <h2 id="decisions" className="mb-4 text-3xl">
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

            <section aria-labelledby="actions" className="mb-10 border-t border-[#dedfd5] pt-8">
              <h2 id="actions" className="mb-4 text-3xl">
                Action items
              </h2>
              {notes.actionItems.length === 0 ? (
                <p className="text-zinc-700">No action items were recorded.</p>
              ) : (
                <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] text-left text-sm">
                  <thead><tr className="border-b border-[#dedfd5] text-xs uppercase tracking-wider text-[#777a70]"><th className="py-3 pr-4">Task</th><th className="py-3 pr-4">Owner</th><th className="py-3 pr-4">Due date</th><th className="py-3">Reference</th></tr></thead>
                  <tbody>
                  {notes.actionItems.map((a, i) => (
                    <tr key={i} className="border-b border-[#ecece4]"><td className="py-4 pr-4 font-semibold">{a.task}</td><td className="py-4 pr-4">{a.owner ?? "Unassigned"}</td><td className="py-4 pr-4">{a.due ?? "Not specified"}</td><td className="py-4"><TimeLink lineId={a.lineId} ms={a.timestampMs} known={known.has(a.lineId)} /></td></tr>
                  ))}
                  </tbody>
                </table>
                </div>
              )}
            </section>
          </>
        )}

        {highlights.length > 0 && (
          <section aria-labelledby="highlights" className="mb-10 border-t border-[#dedfd5] pt-8">
            <h2 id="highlights" className="mb-4 text-3xl">
              Highlights
            </h2>
            <ul className="flex flex-col gap-2">
              {highlights.map((h) => (
                <li key={h.id} className="flex items-baseline gap-3">
                  <i aria-hidden="true" className="ph ph-star" />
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

        <section aria-labelledby="transcript" className="border-t border-[#dedfd5] pt-8">
          <h2 id="transcript" className="mb-4 text-3xl">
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
                  className={`flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded px-2 py-3 scroll-mt-4 target:bg-[#eaf5cf] target:outline-2 target:outline-[#accf59] ${highlights.some((h) => h.lineId === l.id) ? "bg-[#f3f6e8]" : ""}`}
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
