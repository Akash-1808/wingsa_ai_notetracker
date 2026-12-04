"use client";

import { useState } from "react";

/** The only client code on the notes page. Without JavaScript the page is complete; this just adds a button. */
export function CopyLinkButton() {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(window.location.href);
          setState("copied");
        } catch {
          setState("failed");
        }
        setTimeout(() => setState("idle"), 2000);
      }}
      className="rounded-full border border-[#d6d8cf] px-4 py-2 text-sm font-semibold text-zinc-900 transition-colors hover:bg-[#eff3e5] print:hidden"
    >
      {state === "copied" ? "Copied" : state === "failed" ? "Copy failed" : "Copy link"}
    </button>
  );
}
