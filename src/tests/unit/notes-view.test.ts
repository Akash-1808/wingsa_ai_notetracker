import { describe, expect, it } from "vitest";
import { formatDate, formatDuration, highlightViews, lineAt, lineIdSet } from "@/lib/notes/view";
import type { TranscriptLine } from "@/types/shared";

const line = (id: string, startMs: number): TranscriptLine => ({
  id,
  source: "mic",
  speakerKey: "spk:0",
  speaker: "A",
  startMs,
  endMs: startMs + 1000,
  text: id,
  isFinal: true,
});

const lines = [line("a", 1000), line("b", 5000), line("c", 9000)];

describe("notes view helpers", () => {
  it("formats durations", () => {
    expect(formatDuration(20_000)).toBe("under a minute");
    expect(formatDuration(5 * 60_000)).toBe("5 min");
    expect(formatDuration(65 * 60_000)).toBe("1 h 05 min");
  });

  it("formats dates in UTC and tolerates garbage", () => {
    expect(formatDate("2026-12-04T23:59:00.000Z")).toBe("4 Dec 2026");
    expect(formatDate("nope")).toBe("");
  });

  it("finds the last line at or before a timestamp", () => {
    expect(lineAt(lines, 5000)?.id).toBe("b");
    expect(lineAt(lines, 8999)?.id).toBe("b");
    expect(lineAt(lines, 99999)?.id).toBe("c");
    expect(lineAt(lines, 10)?.id).toBe("a"); // before the first line: the first line
    expect(lineAt([], 10)).toBeNull();
  });

  it("sorts highlights and links them to a line", () => {
    const views = highlightViews({
      transcript: lines,
      highlights: [
        { id: "h2", timestampMs: 9500 },
        { id: "h1", timestampMs: 2000, label: "pricing" },
      ],
    });
    expect(views.map((v) => [v.id, v.lineId])).toEqual([
      ["h1", "a"],
      ["h2", "c"],
    ]);
    expect(highlightViews({ transcript: [], highlights: [{ id: "x", timestampMs: 1 }] })[0].lineId).toBeNull();
  });

  it("knows which line ids exist", () => {
    const set = lineIdSet(lines);
    expect(set.has("b")).toBe(true);
    expect(set.has("zzz")).toBe(false);
  });
});
