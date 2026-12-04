"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { checkBrowserSupport } from "@/lib/browser-support";

const CHOICES = [
  { value: "mic", label: "Microphone", hint: "You in the room, or on a call through headphones" },
  { value: "mic,tab", label: "Microphone + browser tab", hint: "You and the other side of an online call" },
  { value: "tab", label: "Browser tab only", hint: "A video, webinar or call playing in another tab" },
] as const;

export function HomeChooser() {
  const router = useRouter();
  const params = useSearchParams();
  const [choice, setChoice] = useState<string>("mic");
  const [support] = useState(() => checkBrowserSupport({ needsTab: false }));

  const go = (sources: string) => {
    const q = new URLSearchParams({ sources });
    for (const k of ["mockFast", "debug"]) {
      const v = params.get(k);
      if (v) q.set(k, v);
    }
    router.push(`/record?${q}`);
  };

  return (
    <div className="flex flex-col gap-5">
      {!support.supported && (
        <div role="alert" className="rounded-lg border border-rose-400 bg-rose-50 px-4 py-3" data-testid="unsupported">
          {support.reasons.map((r) => (
            <p key={r}>{r}</p>
          ))}
        </div>
      )}
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 font-semibold">What should it listen to?</legend>
        {CHOICES.map((c) => (
          <label
            key={c.value}
            className={`flex cursor-pointer items-start gap-3 rounded-lg border-2 px-4 py-3 ${choice === c.value ? "border-zinc-900 bg-zinc-50" : "border-zinc-300"}`}
          >
            <input type="radio" name="sources" value={c.value} checked={choice === c.value} onChange={() => setChoice(c.value)} className="mt-1.5 h-4 w-4" />
            <span>
              <span className="block font-semibold">{c.label}</span>
              <span className="block text-base text-zinc-700">{c.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="flex flex-wrap items-center gap-4">
        <button
          type="button"
          data-testid="record"
          disabled={!support.supported}
          onClick={() => go(choice)}
          className="rounded-lg bg-red-600 px-8 py-3 text-xl font-bold text-white hover:bg-red-700 disabled:opacity-40"
        >
          ● Record
        </button>
        <button type="button" data-testid="replay" onClick={() => go("replay")} className="font-semibold underline">
          Try it with a sample recording
        </button>
      </div>
    </div>
  );
}
