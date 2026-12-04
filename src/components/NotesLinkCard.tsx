"use client";

import { useState } from "react";
import type { NotesLink } from "@/lib/session/recorder";

/** The result of the whole product: a link anyone can open. */
export function NotesLinkCard({ link }: { link: NotesLink }) {
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link.url);
      setCopyState("copied");
      setTimeout(() => setCopyState("idle"), 2000);
    } catch {
      setCopyState("failed");
    }
  };

  return (
    <section data-testid="notes-link-card" className="rounded-xl border border-[#d6e5ad] bg-[#f3f8e9] p-6">
      <h2 className="serif text-3xl text-zinc-950">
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
        <button type="button" onClick={copy} className="pill-button dark">
          {copyState === "copied" ? "Copied" : copyState === "failed" ? "Copy failed — select the link above" : "Copy link"}
        </button>
        <a
          href={link.url}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="open-notes"
          className="pill-button"
        >
          Open notes
        </a>
      </div>
    </section>
  );
}
