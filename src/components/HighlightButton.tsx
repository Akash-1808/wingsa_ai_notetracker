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
      className={`rounded-full border px-5 py-3 text-sm font-bold transition-colors disabled:opacity-40 ${
        flash ? "border-[#b4d94c] bg-[#e6f4bd] text-zinc-950" : "border-[#d7d9cf] bg-white text-zinc-950 hover:bg-[#f1f5e6]"
      }`}
    >
      <i aria-hidden="true" className="ph ph-star" /> Highlight{count > 0 ? ` (${count})` : ""}
    </button>
  );
}
