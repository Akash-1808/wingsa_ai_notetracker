import type { LagStats } from "@/lib/transcript/lag";

/** Speech-to-screen delay of each segment's first words. Shown with `?debug=1`; the demo target is a median under 2 s. */
export function LagBadge({ lag }: { lag: LagStats }) {
  const ok = lag.count > 0 && lag.medianMs < 2000;
  return (
    <span
      data-testid="lag-badge"
      className={`rounded-md px-2 py-1 font-mono text-sm ${lag.count === 0 ? "bg-zinc-200 text-zinc-700" : ok ? "bg-emerald-100 text-emerald-900" : "bg-rose-100 text-rose-900"}`}
    >
      first words: {lag.count === 0 ? "n/a" : `median ${lag.medianMs} ms, p95 ${lag.p95Ms} ms (${lag.count})`}
    </span>
  );
}
