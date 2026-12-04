// Speech-to-screen delay, the number the story's "words within 2 seconds" criterion is judged on.
//
// For a result that covers audio up to `endSec`, lag = now - (when that audio was captured). "firstInterim" is the
// first grey text of each segment (what the audience actually notices); "final" is when the black text lands.

export type LagKind = "firstInterim" | "final";

export interface LagStats {
  count: number;
  medianMs: number;
  p95Ms: number;
}

const EMPTY: LagStats = { count: 0, medianMs: 0, p95Ms: 0 };

export function computeStats(values: readonly number[]): LagStats {
  if (values.length === 0) return EMPTY;
  const s = [...values].sort((a, b) => a - b);
  const n = s.length;
  const median = n % 2 === 1 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
  const p95 = s[Math.max(0, Math.ceil(0.95 * n) - 1)]; // nearest rank
  return { count: n, medianMs: Math.round(median), p95Ms: Math.round(p95) };
}

export class LagTracker {
  private readonly samples: Record<LagKind, number[]> = { firstInterim: [], final: [] };

  record(kind: LagKind, lagMs: number): void {
    this.samples[kind].push(Math.max(0, lagMs));
  }

  stats(kind: LagKind = "firstInterim"): LagStats {
    return computeStats(this.samples[kind]);
  }
}
