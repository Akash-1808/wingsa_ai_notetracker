"use client";

import { useState } from "react";

/** Marks the moment that just passed. The marker lands on the notes page next to the transcript. */
export function HighlightButton({ count, onHighlight, disabled }: { count: number; onHighlight: () => void; disabled?: boolean }) {
  const [flash, setFlash] = useState(false);
  return (
    <button
      type="button"
      data-testid="highlight"
      disabled={disabled}
      onClick={() => {
        onHighlight();
        setFlash(true);
        setTimeout(() => setFlash(false), 600);
      }}
      className={`rounded-lg border-2 px-5 py-3 text-lg font-bold transition-colors disabled:opacity-40 ${
        flash ? "border-yellow-500 bg-yellow-300 text-zinc-950" : "border-yellow-500 bg-yellow-100 text-zinc-950 hover:bg-yellow-200"
      }`}
    >
      ★ Highlight{count > 0 ? ` (${count})` : ""}
    </button>
  );
}
