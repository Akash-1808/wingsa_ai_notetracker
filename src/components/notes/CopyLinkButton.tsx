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
      className="rounded-md border-2 border-zinc-900 px-3 py-1.5 text-base font-semibold text-zinc-900 print:hidden"
    >
      {state === "copied" ? "Copied" : state === "failed" ? "Copy failed" : "Copy link"}
    </button>
  );
}
