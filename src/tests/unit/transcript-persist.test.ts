import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { TranscriptEngine } from "@/lib/transcript/engine";
import { attachPersistence, openPersistence } from "@/lib/transcript/persist";
import type { SttResult, TranscriptLine } from "@/types/shared";

let dbCounter = 0;
const freshDb = () => `venxa-test-${++dbCounter}`;

const line = (id: string, startMs: number, text = id): TranscriptLine => ({
  id,
  source: "mic",
  speakerKey: "spk:0",
  speaker: "Speaker 1",
  startMs,
  endMs: startMs + 500,
  text,
  isFinal: true,
});

const result = (segmentId: string, isFinal: boolean, text: string, startSec: number, speaker: number | null = null): SttResult => ({
  source: "mic",
  segmentId,
  text,
  isFinal,
  startSec,
  endSec: startSec + 1,
  speaker,
});

const newEngine = () =>
  new TranscriptEngine({ sources: ["mic"], recordingStartPerf: 0, now: () => 0, schedule: () => {}, log: () => {} });

describe("persistence", () => {
  it("writes lines and returns them in time order", async () => {
    const p = await openPersistence(freshDb());
    await p.startSession({ id: "s1", startedAt: 100, sources: ["mic"] });
    await p.putLine("s1", line("b", 2000));
    await p.putLine("s1", line("a", 1000));
    expect((await p.getLines("s1")).map((l) => l.id)).toEqual(["a", "b"]);
    expect(await p.getLines("other")).toEqual([]);
    // stored lines come back without the sessionId bookkeeping field
    expect(Object.keys((await p.getLines("s1"))[0])).not.toContain("sessionId");
  });

  it("putLine on the same id updates instead of duplicating; deleteLine removes", async () => {
    const p = await openPersistence(freshDb());
    await p.startSession({ id: "s1", startedAt: 100, sources: ["mic"] });
    await p.putLine("s1", line("a", 0, "first"));
    await p.putLine("s1", line("a", 0, "edited"));
    expect((await p.getLines("s1")).map((l) => l.text)).toEqual(["edited"]);
    await p.deleteLine("s1", "a");
    expect(await p.getLines("s1")).toEqual([]);
  });

  it("keeps speakers, highlights (no duplicates) and status", async () => {
    const p = await openPersistence(freshDb());
    await p.startSession({ id: "s1", startedAt: 100, sources: ["mic"] });
    await p.setSpeakers("s1", { "spk:0": "Asha" });
    await p.addHighlight("s1", { id: "h1", timestampMs: 5000, label: "decision" });
    await p.addHighlight("s1", { id: "h1", timestampMs: 5000, label: "decision" });
    await p.setStatus("s1", "stopped", { durationMs: 9000 });
    expect(await p.getSession("s1")).toMatchObject({
      status: "stopped",
      durationMs: 9000,
      speakers: { "spk:0": "Asha" },
      highlights: [{ id: "h1", timestampMs: 5000, label: "decision" }],
    });
  });

  it("updating a session that does not exist does nothing", async () => {
    const p = await openPersistence(freshDb());
    await p.setStatus("ghost", "submitted");
    expect(await p.getSession("ghost")).toBeUndefined();
  });

  it("findUnfinished returns the newest session that was not submitted", async () => {
    const p = await openPersistence(freshDb());
    expect(await p.findUnfinished()).toBeNull();
    await p.startSession({ id: "old", startedAt: 100, sources: ["mic"] });
    await p.startSession({ id: "new", startedAt: 200, sources: ["mic"] });
    await p.startSession({ id: "done", startedAt: 300, sources: ["mic"] });
    await p.setStatus("done", "submitted", { meetingId: "m1" });
    expect((await p.findUnfinished())?.id).toBe("new");
    await p.setStatus("new", "submitted");
    expect((await p.findUnfinished())?.id).toBe("old");
  });

  it("discard removes the session and only its lines", async () => {
    const p = await openPersistence(freshDb());
    await p.startSession({ id: "a", startedAt: 1, sources: ["mic"] });
    await p.startSession({ id: "b", startedAt: 2, sources: ["mic"] });
    await p.putLine("a", line("x", 0));
    await p.putLine("b", line("y", 0));
    await p.discard("a");
    expect(await p.getSession("a")).toBeUndefined();
    expect(await p.getLines("a")).toEqual([]);
    expect((await p.getLines("b")).map((l) => l.id)).toEqual(["y"]);
  });

  it("data survives closing and reopening the database", async () => {
    const name = freshDb();
    const p1 = await openPersistence(name);
    await p1.startSession({ id: "s1", startedAt: 1, sources: ["mic"] });
    await p1.putLine("s1", line("a", 0));
    p1.close();
    const p2 = await openPersistence(name);
    expect((await p2.getLines("s1")).map((l) => l.id)).toEqual(["a"]);
    expect((await p2.findUnfinished())?.id).toBe("s1");
  });
});

describe("attachPersistence", () => {
  it("saves each final line, not interims, and the speaker names", async () => {
    const p = await openPersistence(freshDb());
    await p.startSession({ id: "s1", startedAt: 1, sources: ["mic"] });
    const engine = newEngine();
    const stop = attachPersistence(engine, p, "s1");
    engine.handleResult(result("a", false, "grey", 0));
    engine.handleResult(result("a", true, "first line", 0, 0));
    engine.handleResult(result("b", false, "still grey", 2));
    engine.rename("spk:0", "Asha");
    await stop();
    expect((await p.getLines("s1")).map((l) => l.text)).toEqual(["first line"]);
    expect((await p.getSession("s1"))?.speakers).toEqual({ "spk:0": "Asha" });
  });

  it("removes a saved line when an empty final deletes it", async () => {
    const p = await openPersistence(freshDb());
    await p.startSession({ id: "s1", startedAt: 1, sources: ["mic"] });
    const engine = newEngine();
    const stop = attachPersistence(engine, p, "s1");
    engine.handleResult(result("a", true, "will vanish", 0, 0));
    engine.handleResult(result("a", true, "", 0));
    await stop();
    expect(await p.getLines("s1")).toEqual([]);
  });

  it("a saved session restores into a new engine, names included", async () => {
    const p = await openPersistence(freshDb());
    await p.startSession({ id: "s1", startedAt: 1, sources: ["mic"] });
    const first = newEngine();
    const stop = attachPersistence(first, p, "s1");
    first.handleResult(result("a", true, "hello", 0, 0));
    first.handleResult(result("b", true, "world", 2, 1));
    first.rename("spk:1", "Ben");
    await stop();

    const row = await p.getSession("s1");
    const second = newEngine();
    second.load(await p.getLines("s1"), row!.speakers);
    expect(second.getLines().map((l) => [l.text, l.speaker])).toEqual([
      ["hello", "Speaker 1"],
      ["world", "Ben"],
    ]);
  });

  it("a failing write is reported and later writes still run", async () => {
    const real = await openPersistence(freshDb());
    await real.startSession({ id: "s1", startedAt: 1, sources: ["mic"] });
    let calls = 0;
    const flaky = {
      ...real,
      putLine: async (...args: Parameters<typeof real.putLine>) => {
        if (++calls === 1) throw new Error("quota");
        return real.putLine(...args);
      },
    };
    const errors: unknown[] = [];
    const engine = newEngine();
    const stop = attachPersistence(engine, flaky, "s1", (e) => errors.push(e));
    engine.handleResult(result("a", true, "lost", 0, 0));
    engine.handleResult(result("b", true, "kept", 2, 0));
    await stop();
    expect(errors).toHaveLength(1);
    expect((await real.getLines("s1")).map((l) => l.text)).toEqual(["kept"]);
  });
});
