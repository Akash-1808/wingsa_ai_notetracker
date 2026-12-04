import { describe, expect, it } from "vitest";
import { AppError } from "@/lib/errors";
import { ResilientProvider } from "@/lib/stt/resilient";
import type {
  AudioChunk,
  SttConnectOptions,
  SttProvider,
  SttResult,
  SttStatus,
} from "@/types/shared";

/** A single-connection provider the test drives by hand. */
class FakeConn implements SttProvider {
  connectOpts: SttConnectOptions | null = null;
  audio: AudioChunk[] = [];
  finished = false;
  closed = false;
  failConnect = false;
  private r: Array<(r: SttResult) => void> = [];
  private e: Array<(e: AppError) => void> = [];
  private s: Array<(s: SttStatus) => void> = [];

  async connect(opts: SttConnectOptions) {
    this.connectOpts = opts;
    if (this.failConnect) throw new AppError("STT_UNAVAILABLE");
  }
  sendAudio(c: AudioChunk) {
    this.audio.push(c);
  }
  async finish() {
    this.finished = true;
  }
  close() {
    this.closed = true;
  }
  onResult(cb: (r: SttResult) => void) {
    this.r.push(cb);
  }
  onError(cb: (e: AppError) => void) {
    this.e.push(cb);
  }
  onStatus(cb: (s: SttStatus) => void) {
    this.s.push(cb);
  }
  // test helpers
  result(segmentId: string, isFinal: boolean, startSec: number, endSec: number, text = "t") {
    for (const cb of this.r) cb({ source: "mic", segmentId, isFinal, text, startSec, endSec, speaker: null });
  }
  drop() {
    for (const cb of this.e) cb(new AppError("STT_CONNECTION_LOST"));
    for (const cb of this.s) cb("closed");
  }
}

const opts: SttConnectOptions = { sessionId: "s", source: "mic", language: "en", diarize: true, resume: false };
const chunk = (id: number, sec = 0.2): AudioChunk => ({
  source: "mic",
  pcm16: new Int16Array([id]),
  capturedAtMs: 0,
  durationMs: sec * 1000,
});
const ids = (c: FakeConn) => c.audio.map((a) => a.pcm16[0]);
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

function setup(over: { failFirst?: number; always?: boolean } = {}) {
  const conns: FakeConn[] = [];
  let created = 0;
  const factory = () => {
    const c = new FakeConn();
    created += 1;
    // `failFirst` reconnect attempts (after the initial connection) fail
    if (over.always ? created > 1 : created > 1 && created <= 1 + (over.failFirst ?? 0)) c.failConnect = true;
    conns.push(c);
    return c;
  };
  const sleeps: number[] = [];
  const p = new ResilientProvider(factory, { sleep: async (ms) => void sleeps.push(ms) });
  const results: SttResult[] = [];
  const errors: AppError[] = [];
  const statuses: SttStatus[] = [];
  p.onResult((r) => results.push(r));
  p.onError((e) => errors.push(e));
  p.onStatus((s) => statuses.push(s));
  return { p, conns, sleeps, results, errors, statuses };
}

describe("ResilientProvider", () => {
  it("passes audio and results straight through while connected", async () => {
    const s = setup();
    await s.p.connect(opts);
    s.p.sendAudio(chunk(1));
    s.conns[0].result("s0", true, 0, 1);
    expect(ids(s.conns[0])).toEqual([1]);
    expect(s.results).toEqual([{ source: "mic", segmentId: "s0", isFinal: true, text: "t", startSec: 0, endSec: 1, speaker: null }]);
    expect(s.statuses).toEqual(["connecting", "open"]);
  });

  it("a failed first connect rejects (the recording does not start)", async () => {
    const s = setup({ always: true });
    // make the FIRST connection fail too
    const p = new ResilientProvider(() => {
      const c = new FakeConn();
      c.failConnect = true;
      return c;
    });
    await expect(p.connect(opts)).rejects.toMatchObject({ code: "STT_UNAVAILABLE" });
    void s;
  });

  it("on a drop: reconnects with resume, resends audio after the last final, offsets later results", async () => {
    const s = setup();
    await s.p.connect(opts);
    // 6 chunks of 0.5 s = 3 s of audio; a final ends at 1.5 s (after chunk 3)
    for (let i = 1; i <= 6; i++) s.p.sendAudio(chunk(i, 0.5));
    s.conns[0].result("s0", true, 0, 1.5);
    s.conns[0].drop();
    await flush();

    expect(s.conns).toHaveLength(2);
    expect(s.conns[1].connectOpts).toMatchObject({ resume: true, diarize: true, sessionId: "s" });
    // chunks 1-3 end at or before 1.5 s; chunks 4-6 are resent
    expect(ids(s.conns[1])).toEqual([4, 5, 6]);
    expect(s.sleeps).toEqual([500]);
    expect(s.statuses).toEqual(["connecting", "open", "reconnecting", "open"]);

    // the new connection's clock starts at its first resent chunk (1.5 s on the stream timeline)
    s.conns[1].result("r1-s0", true, 0, 1.0, "after");
    const last = s.results.at(-1)!;
    expect(last).toMatchObject({ segmentId: "r1-s0", startSec: 1.5, endSec: 2.5, text: "after" });

    // new audio goes to the new connection only
    s.p.sendAudio(chunk(7, 0.5));
    expect(ids(s.conns[1])).toEqual([4, 5, 6, 7]);
    expect(ids(s.conns[0])).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("reports the drop once, and retracts the interim that was open", async () => {
    const s = setup();
    await s.p.connect(opts);
    s.p.sendAudio(chunk(1, 1));
    s.conns[0].result("s0", false, 0, 0.6, "hel");
    s.conns[0].drop();
    await flush();
    expect(s.errors.map((e) => e.code)).toEqual(["STT_CONNECTION_LOST"]);
    const retract = s.results.at(-1)!;
    expect(retract).toMatchObject({ segmentId: "s0", isFinal: true, text: "" });
  });

  it("audio sent while reconnecting is buffered and delivered to the new connection", async () => {
    const conns: FakeConn[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const p = new ResilientProvider(
      () => {
        const c = new FakeConn();
        if (conns.length > 0) {
          const orig = c.connect.bind(c);
          c.connect = async (o) => {
            await gate; // the reconnect is "in progress" until released
            return orig(o);
          };
        }
        conns.push(c);
        return c;
      },
      { sleep: async () => {} },
    );
    await p.connect(opts);
    p.sendAudio(chunk(1));
    conns[0].drop();
    await flush();
    p.sendAudio(chunk(2)); // arrives mid-reconnect
    p.sendAudio(chunk(3));
    release();
    await flush();
    expect(ids(conns[1])).toEqual([1, 2, 3]); // nothing was final, so everything buffered is resent
    expect(ids(conns[0])).toEqual([1]);
  });

  it("retries with backoff 0.5, 1, 2, 4, 8 s and recovers on a later attempt", async () => {
    const s = setup({ failFirst: 2 });
    await s.p.connect(opts);
    s.p.sendAudio(chunk(1));
    s.conns[0].drop();
    await flush();
    expect(s.sleeps).toEqual([500, 1000, 2000]);
    expect(s.conns).toHaveLength(4);
    expect(s.conns[1].closed && s.conns[2].closed).toBe(true); // failed attempts are cleaned up
    expect(s.statuses.at(-1)).toBe("open");
    expect(ids(s.conns[3])).toEqual([1]);
  });

  it("gives up after 5 failed attempts with STT_GAVE_UP and stops sending", async () => {
    const s = setup({ always: true });
    await s.p.connect(opts);
    s.conns[0].drop();
    await flush();
    expect(s.sleeps).toEqual([500, 1000, 2000, 4000, 8000]);
    expect(s.errors.map((e) => e.code)).toEqual(["STT_CONNECTION_LOST", "STT_GAVE_UP"]);
    expect(s.statuses.at(-1)).toBe("closed");
    s.p.sendAudio(chunk(9)); // must not throw
    await s.p.finish(); // Stop still completes
  });

  it("keeps only the recent audio: 10 s while connected", async () => {
    const s = setup();
    await s.p.connect(opts);
    for (let i = 1; i <= 100; i++) s.p.sendAudio(chunk(i, 0.5)); // 50 s, no finals
    s.conns[0].drop();
    await flush();
    const resent = ids(s.conns[1]);
    expect(resent.length).toBeLessThanOrEqual(21);
    expect(resent.at(-1)).toBe(100);
    // offset = start of the first resent chunk
    s.conns[1].result("r1-s0", true, 0, 0.5);
    expect(s.results.at(-1)!.startSec).toBeCloseTo((resent[0] - 1) * 0.5, 5);
  });

  it("offsets accumulate across two drops", async () => {
    const s = setup();
    await s.p.connect(opts);
    for (let i = 1; i <= 4; i++) s.p.sendAudio(chunk(i, 0.5)); // 2 s
    s.conns[0].result("s0", true, 0, 1.0);
    s.conns[0].drop();
    await flush();
    s.conns[1].result("r1-s0", true, 0, 0.5); // stream time 1.0 .. 1.5
    for (let i = 5; i <= 6; i++) s.p.sendAudio(chunk(i, 0.5)); // up to 3 s
    s.conns[1].drop();
    await flush();
    // last final ended at 1.5 s: chunks starting at 1.5 s and later are resent: chunk 4 (1.5-2.0), 5, 6
    expect(ids(s.conns[2])).toEqual([4, 5, 6]);
    s.conns[2].result("r2-s0", true, 0, 0.5);
    expect(s.results.at(-1)).toMatchObject({ startSec: 1.5, endSec: 2.0 });
  });

  it("ignores results from a replaced connection", async () => {
    const s = setup();
    await s.p.connect(opts);
    s.conns[0].drop();
    await flush();
    const before = s.results.length;
    s.conns[0].result("late", true, 0, 1);
    expect(s.results).toHaveLength(before);
  });

  it("finish flushes the live connection and does not reconnect", async () => {
    const s = setup();
    await s.p.connect(opts);
    await s.p.finish();
    expect(s.conns[0].finished).toBe(true);
    s.conns[0].drop(); // the server closing after `finished` is expected
    await flush();
    expect(s.conns).toHaveLength(1);
    expect(s.errors).toHaveLength(0);
    expect(s.statuses.at(-1)).toBe("closed");
  });

  it("close stops everything and never reconnects", async () => {
    const s = setup();
    await s.p.connect(opts);
    s.p.close();
    s.conns[0].drop();
    await flush();
    expect(s.conns).toHaveLength(1);
    expect(s.conns[0].closed).toBe(true);
    expect(s.errors).toHaveLength(0);
  });
});
