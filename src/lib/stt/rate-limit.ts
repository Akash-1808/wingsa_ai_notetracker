// Tiny fixed-window limiter for /api/stt-token (30 calls per minute per client). In memory: good enough for one
// server process; with several instances each enforces its own window, which is still a useful brake.

export interface RateLimiter {
  /** true = allowed. */
  hit(key: string, nowMs?: number): boolean;
}

export function createRateLimiter(limit: number, windowMs: number): RateLimiter {
  const windows = new Map<string, { start: number; count: number }>();
  return {
    hit(key, nowMs = Date.now()) {
      if (windows.size > 5000) {
        // Bounded memory: drop expired windows when the map grows.
        for (const [k, w] of windows) if (nowMs - w.start >= windowMs) windows.delete(k);
      }
      const w = windows.get(key);
      if (!w || nowMs - w.start >= windowMs) {
        windows.set(key, { start: nowMs, count: 1 });
        return true;
      }
      w.count += 1;
      return w.count <= limit;
    },
  };
}
