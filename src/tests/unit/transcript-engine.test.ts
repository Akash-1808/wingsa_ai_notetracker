import { describe, expect, it, vi } from "vitest";
import { scriptedMeeting, scriptToSttStream } from "@/fixtures/transcriptStream";
import { TranscriptEngine, type EngineOptions } from "@/lib/transcript/engine";
import { computeStats, LagTracker } from "@/lib/transcript/lag";
import { SpeakerRegistry } from "@/lib/transcript/speakers";
import type { AudioSource, SttResult } from "@/types/shared";

function make(over: Partial<EngineOptions> = {}) {
  let n = 0;
  let nowMs = 0;
  const frames: Array<() => void> = [];
  const engine = new TranscriptEngine({
    sources: ["mic"],
    recordingStartPerf: 1000,
    now: () => nowMs,
    newId: () => `L${++n}`,
    schedule: (fn) => frames.push(fn),
    log: () => {},
    ...over,
  });
  return {
    engine,
    setNow: (v: number) => (nowMs = v),
    frame: () => frames.splice(0).forEach((f) => f()),
    frames,
  };
}

const res = (
  segmentId: string,
  isFinal: boolean,
  text: string,
  startSec = 0,
  endSec = 1,
  speaker: number | null = null,
  source: AudioSource = "mic",
): SttResult => ({ source, segmentId, text, isFinal, startSec, endSec, speaker });

describe("interim and final", () => {
  it("interim, interim, final gives one line with the same id", () => {
    const { engine } = make();
    engine.handleResult(res("s0", false, "hel"));
    const id = engine.getLines()[0].id;
    engine.handleResult(res("s0", false, "hello wor"));
    expect(engine.getLines()).toHaveLength(1);
    expect(engine.getLines()[0]).toMatchObject({ id, text: "hello wor", isFinal: false });
    engine.handleResult(res("s0", true, "hello world", 0, 2));
    expect(engine.getLines()).toHaveLength(1);
    expect(engine.getLines()[0]).toMatchObject({ id, text: "hello world", isFinal: true, endMs: 2000 });
  });

  it("a final with no earlier interim still makes a line", () => {
    const { engine } = make();
    engine.handleResult(res("s0", true, "straight to final"));
    expect(engine.getLines()).toMatchObject([{ text: "straight to final", isFinal: true }]);
  });

  it("an empty final deletes the line; an empty interim is ignored", () => {
    const { engine } = make();
    const removed = vi.fn();
    engine.onRemoved(removed);
    engine.handleResult(res("s0", false, "   "));
    expect(engine.getLines()).toHaveLength(0);
    engine.handleResult(res("s0", false, "noise"));
    const id = engine.getLines()[0].id;
    engine.handleResult(res("s0", true, ""));
    expect(engine.getLines()).toHaveLength(0);
    expect(removed).toHaveBeenCalledWith(id);
    engine.handleResult(res("s9", true, "")); // unknown segment: nothing happens
    expect(removed).toHaveBeenCalledTimes(1);
  });

  it("text is trimmed", () => {
    const { engine } = make();
    engine.handleResult(res("s0", true, "  hi there \n"));
    expect(engine.getLines()[0].text).toBe("hi there");
  });

  it("lines stay ordered by start time even if they arrive out of order", () => {
    const { engine } = make();
    engine.handleResult(res("b", true, "second", 5, 6));
    engine.handleResult(res("a", true, "first", 1, 2));
    engine.handleResult(res("c", true, "third", 9, 10));
    expect(engine.getLines().map((l) => l.text)).toEqual(["first", "second", "third"]);
  });

  it("an interim that moves earlier is re-sorted", () => {
    const { engine } = make();
    engine.handleResult(res("a", true, "one", 1, 2));
    engine.handleResult(res("b", false, "two", 6, 7));
    engine.handleResult(res("b", false, "two", 0.5, 7));
    expect(engine.getLines().map((l) => l.text)).toEqual(["two", "one"]);
  });
});

describe("two sources", () => {
  it("keep separate segments even when the ids match, and the source is the speaker", () => {
    const { engine } = make({ sources: ["mic", "tab"] });
    engine.handleResult(res("s0", false, "from the mic", 0, 1, null, "mic"));
    engine.handleResult(res("s0", false, "from the tab", 0.2, 1, null, "tab"));
    expect(engine.getLines()).toHaveLength(2);
    engine.handleResult(res("s0", true, "mic final", 0, 1, 0, "mic")); // a stray speaker id is ignored
    const lines = engine.getLines();
    expect(lines.find((l) => l.source === "mic")).toMatchObject({ text: "mic final", speakerKey: "mic", speaker: "You" });
    expect(lines.find((l) => l.source === "tab")).toMatchObject({ text: "from the tab", speakerKey: "tab", speaker: "Remote" });
  });
});

describe("speakers (one source)", () => {
  it("uses the diarization speaker on finals and numbers speakers by first appearance", () => {
    const { engine } = make();
    engine.handleResult(res("s0", true, "a", 0, 1, 1));
    engine.handleResult(res("s1", true, "b", 2, 3, 0));
    engine.handleResult(res("s2", true, "c", 4, 5, 1));
    expect(engine.getLines().map((l) => [l.speakerKey, l.speaker])).toEqual([
      ["spk:1", "Speaker 1"],
      ["spk:0", "Speaker 2"],
      ["spk:1", "Speaker 1"],
    ]);
  });

  it("a null speaker inherits the previous line's key for that source, else the source", () => {
    const { engine } = make();
    engine.handleResult(res("s0", true, "no idea yet", 0, 1, null));
    expect(engine.getLines()[0]).toMatchObject({ speakerKey: "mic", speaker: "You" });
    engine.handleResult(res("s1", true, "known", 2, 3, 0));
    engine.handleResult(res("s2", false, "interim after", 4, 5, null));
    expect(engine.getLines()[2]).toMatchObject({ speakerKey: "spk:0", speaker: "Speaker 1" });
  });

  it("an interim takes its final's speaker when the final arrives", () => {
    const { engine } = make();
    engine.handleResult(res("s0", true, "first", 0, 1, 0));
    engine.handleResult(res("s1", false, "second", 2, 3, null));
    expect(engine.getLines()[1].speakerKey).toBe("spk:0");
    engine.handleResult(res("s1", true, "second", 2, 3, 1));
    expect(engine.getLines()[1]).toMatchObject({ speakerKey: "spk:1", speaker: "Speaker 2" });
  });

  it("rename updates every line, past and future", () => {
    const { engine } = make();
    engine.handleResult(res("s0", true, "a", 0, 1, 0));
    engine.handleResult(res("s1", true, "b", 2, 3, 1));
    engine.rename("spk:0", "Asha");
    expect(engine.getLines().map((l) => l.speaker)).toEqual(["Asha", "Speaker 2"]);
    engine.handleResult(res("s2", true, "c", 4, 5, 0));
    expect(engine.getLines().map((l) => l.speaker)).toEqual(["Asha", "Speaker 2", "Asha"]);
    expect(engine.getSpeakers()).toEqual({ "spk:0": "Asha", "spk:1": "Speaker 2" });
  });

  it("an empty rename restores the default", () => {
    const { engine } = make();
    engine.handleResult(res("s0", true, "a", 0, 1, 0));
    engine.rename("spk:0", "Asha");
    engine.rename("spk:0", "   ");
    expect(engine.getLines()[0].speaker).toBe("Speaker 1");
  });

  it("emits a speaker event for a new key and for a rename, not for repeats", () => {
    const { engine } = make();
    const cb = vi.fn();
    engine.onSpeakers(cb);
    engine.handleResult(res("s0", true, "a", 0, 1, 0));
    engine.handleResult(res("s1", true, "b", 2, 3, 0));
    expect(cb).toHaveBeenCalledTimes(1);
    engine.rename("spk:0", "Asha");
    expect(cb).toHaveBeenCalledTimes(2);
    engine.rename("spk:0", "Asha"); // no change
    expect(cb).toHaveBeenCalledTimes(2);
  });
});

describe("SpeakerRegistry", () => {
  it("defaults and normalises names", () => {
    const r = new SpeakerRegistry();
    expect([r.nameFor("mic"), r.nameFor("tab")]).toEqual(["You", "Remote"]);
    r.register("spk:3");
    expect(r.nameFor("spk:3")).toBe("Speaker 1");
    r.rename("spk:3", "  Dr.   Rao  ");
    expect(r.nameFor("spk:3")).toBe("Dr. Rao");
    expect(r.rename("spk:3", "Dr. Rao")).toBe(false);
  });
});

describe("times", () => {
  it("startMs = (stream start - recording start) + startSec * 1000", () => {
    const { engine } = make({ sources: ["mic", "tab"] });
    engine.setStreamStart("mic", 1000); // recording start
    engine.setStreamStart("tab", 1750); // the tab stream began 750 ms later
    engine.handleResult(res("s0", true, "mic", 2, 3, null, "mic"));
    engine.handleResult(res("s0", true, "tab", 2, 3, null, "tab"));
    const byText = Object.fromEntries(engine.getLines().map((l) => [l.text, l]));
    expect(byText.mic).toMatchObject({ startMs: 2000, endMs: 3000 });
    expect(byText.tab).toMatchObject({ startMs: 2750, endMs: 3750 });
  });

  it("falls back to the recording start when a stream start was not set", () => {
    const { engine } = make();
    engine.handleResult(res("s0", true, "x", 1.5, 2));
    expect(engine.getLines()[0].startMs).toBe(1500);
  });
});

describe("lag", () => {
  it("measures now - (stream start + endSec) and records first interim and final separately", () => {
    const { engine, setNow } = make();
    engine.setStreamStart("mic", 1000);
    setNow(1000 + 3000 + 900); // audio up to 3 s, seen 900 ms later
    engine.handleResult(res("s0", false, "hi", 2, 3));
    expect(engine.getLines()[0].lagMs).toBe(900);
    setNow(1000 + 3000 + 1700);
    engine.handleResult(res("s0", false, "hi there", 2, 3)); // not the first interim: not recorded again
    setNow(1000 + 4000 + 400);
    engine.handleResult(res("s0", true, "hi there you", 2, 4));
    expect(engine.getLines()[0].lagMs).toBe(400);
    expect(engine.lagStats("firstInterim")).toEqual({ count: 1, medianMs: 900, p95Ms: 900 });
    expect(engine.lagStats("final")).toEqual({ count: 1, medianMs: 400, p95Ms: 400 });
  });

  it("never reports negative lag (a mock running faster than real time)", () => {
    const { engine, setNow } = make();
    setNow(1000);
    engine.handleResult(res("s0", true, "early", 0, 9));
    expect(engine.getLines()[0].lagMs).toBe(0);
  });

  it("logs a summary every 10 finals", () => {
    const log = vi.fn();
    const { engine } = make({ log });
    for (let i = 0; i < 20; i++) engine.handleResult(res(`s${i}`, true, `t${i}`, i, i + 0.5));
    expect(log).toHaveBeenCalledTimes(2);
    expect(log.mock.calls[0][0]).toContain("[lag]");
  });
});

describe("computeStats / LagTracker", () => {
  it("median and p95 on known numbers", () => {
    const hundred = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(computeStats(hundred)).toEqual({ count: 100, medianMs: 51, p95Ms: 95 }); // median 50.5 rounds to 51
    expect(computeStats([10, 20, 30])).toEqual({ count: 3, medianMs: 20, p95Ms: 30 });
    expect(computeStats([5])).toEqual({ count: 1, medianMs: 5, p95Ms: 5 });
    expect(computeStats([])).toEqual({ count: 0, medianMs: 0, p95Ms: 0 });
  });

  it("tracks the two kinds apart and clamps below zero", () => {
    const t = new LagTracker();
    t.record("firstInterim", 100);
    t.record("firstInterim", -50);
    t.record("final", 700);
    expect(t.stats()).toEqual({ count: 2, medianMs: 50, p95Ms: 100 });
    expect(t.stats("final").medianMs).toBe(700);
  });
});

describe("change events", () => {
  it("coalesce to one per frame", () => {
    const { engine, frame, frames } = make();
    const cb = vi.fn();
    engine.onChange(cb);
    for (let i = 0; i < 5; i++) engine.handleResult(res("s0", false, `w${i}`));
    expect(frames).toHaveLength(1);
    expect(cb).not.toHaveBeenCalled();
    frame();
    expect(cb).toHaveBeenCalledTimes(1);
    engine.handleResult(res("s0", true, "done"));
    frame();
    expect(cb).toHaveBeenCalledTimes(2);
  });

  it("getLines returns the same array until something changes", () => {
    const { engine } = make();
    engine.handleResult(res("s0", true, "a"));
    const a = engine.getLines();
    expect(engine.getLines()).toBe(a);
    engine.handleResult(res("s1", true, "b", 2, 3));
    expect(engine.getLines()).not.toBe(a);
  });

  it("unsubscribe stops callbacks", () => {
    const { engine, frame } = make();
    const cb = vi.fn();
    const off = engine.onChange(cb);
    off();
    engine.handleResult(res("s0", true, "a"));
    frame();
    expect(cb).not.toHaveBeenCalled();
  });
});

describe("finalizeOpenLines and load", () => {
  it("makes grey lines final at Stop and reports each as final", () => {
    const { engine } = make();
    const finals = vi.fn();
    engine.handleResult(res("s0", true, "done", 0, 1));
    engine.handleResult(res("s1", false, "still grey", 2, 3));
    engine.onFinal(finals);
    engine.finalizeOpenLines();
    expect(engine.getLines().every((l) => l.isFinal)).toBe(true);
    expect(finals).toHaveBeenCalledTimes(1);
    expect(finals.mock.calls[0][0]).toMatchObject({ text: "still grey", isFinal: true });
    expect(engine.getFinalLines()).toHaveLength(2);
  });

  it("getFinalLines excludes interims", () => {
    const { engine } = make();
    engine.handleResult(res("s0", true, "done", 0, 1));
    engine.handleResult(res("s1", false, "grey", 2, 3));
    expect(engine.getFinalLines().map((l) => l.text)).toEqual(["done"]);
  });

  it("load restores lines and names; later speakers continue the numbering", () => {
    const a = make().engine;
    a.handleResult(res("s0", true, "hello", 0, 1, 0));
    a.rename("spk:0", "Asha");
    const saved = { lines: a.getFinalLines(), speakers: a.getSpeakers() };

    const b = make().engine;
    b.load(saved.lines, saved.speakers);
    expect(b.getLines()).toMatchObject([{ text: "hello", speaker: "Asha", isFinal: true }]);
    b.handleResult(res("r1-s0", true, "new voice", 5, 6, 3));
    expect(b.getLines().at(-1)).toMatchObject({ speakerKey: "spk:3", speaker: "Speaker 2" });
  });
});

describe("the whole scripted meeting", () => {
  it("replays into exactly the scripted lines, with correct speakers", () => {
    const { engine } = make();
    for (const { result } of scriptToSttStream(scriptedMeeting)) engine.handleResult(result);
    const lines = engine.getLines();
    expect(lines).toHaveLength(scriptedMeeting.lines.length);
    expect(lines.every((l) => l.isFinal)).toBe(true);
    expect(lines.map((l) => l.text)).toEqual(scriptedMeeting.lines.map((l) => l.text));
    expect(new Set(lines.map((l) => l.speakerKey))).toEqual(new Set(["spk:0", "spk:1"]));
  });
});
