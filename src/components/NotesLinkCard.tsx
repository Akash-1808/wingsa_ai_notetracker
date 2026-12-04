"use client";

import { useState } from "react";
import type { NotesLink } from "@/lib/session/recorder";

/** The result of the whole product: a link anyone can open. */
export function NotesLinkCard({ link }: { link: NotesLink }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked: the link is selectable text */
    }
  };

  return (
    <section data-testid="notes-link-card" className="rounded-xl border-2 border-emerald-600 bg-emerald-50 p-5">
      <h2 className="text-xl font-bold text-zinc-950">
        {link.status === "pending" ? "Your meeting is saved" : link.status === "ready" ? "Your notes are ready" : "Your transcript is ready"}
      </h2>
      {link.stopToNotesMs !== null && (
        <p className="text-zinc-800" data-testid="stop-to-notes">
          {link.status === "ready" ? "Notes ready in" : "Done in"} {(link.stopToNotesMs / 1000).toFixed(1)} s
        </p>
      )}
      {link.status === "transcript_only" && (
        <p className="text-zinc-800">We couldn&apos;t write notes this time. The full transcript is on the page.</p>
      )}
      {link.status === "pending" && <p className="text-zinc-800">Notes are still being written; the page updates itself.</p>}
      <p className="mt-3 break-all rounded-md bg-white px-3 py-2 font-mono text-base" data-testid="notes-url">
        {link.url}
      </p>
      <div className="mt-3 flex gap-3">
        <button type="button" onClick={copy} className="rounded-md bg-zinc-900 px-4 py-2 font-semibold text-white">
          {copied ? "Copied" : "Copy link"}
        </button>
        <a
          href={link.url}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="open-notes"
          className="rounded-md border-2 border-zinc-900 px-4 py-2 font-semibold text-zinc-900"
        >
          Open notes
        </a>
      </div>
    </section>
  );
}
