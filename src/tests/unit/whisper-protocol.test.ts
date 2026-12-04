import { describe, expect, it } from "vitest";
import { buildStart, mapCloseCode, mapServerError, parseServerMessage } from "@/lib/stt/whisper-protocol";

const opts = { sessionId: "sess", source: "mic" as const, language: "en", diarize: true, resume: false };

describe("buildStart", () => {
  it("serializes the start message exactly as the server expects", () => {
    expect(JSON.parse(buildStart(opts, "tok"))).toEqual({
      type: "start",
      token: "tok",
      sessionId: "sess",
      source: "mic",
      language: "en",
      diarize: true,
      resume: false,
      sampleRate: 16000,
    });
  });

  it("keeps a null language (auto-detect) as null", () => {
    expect(JSON.parse(buildStart({ ...opts, language: null }, "t")).language).toBeNull();
  });
});

describe("parseServerMessage", () => {
  const parse = (o: unknown) => parseServerMessage(JSON.stringify(o), "tab");

  it("ready", () => {
    expect(parse({ type: "ready", model: "large-v3-turbo", diarize: true })).toEqual({
      kind: "ready",
      model: "large-v3-turbo",
      diarize: true,
    });
  });

  it("interim result: adds the source, drops any speaker", () => {
    const m = parse({ type: "result", segmentId: "s1", isFinal: false, text: "hello", startSec: 1, endSec: 2, speaker: 1 });
    expect(m).toEqual({
      kind: "result",
      result: { source: "tab", segmentId: "s1", text: "hello", isFinal: false, startSec: 1, endSec: 2, speaker: null },
    });
  });

  it("final result keeps the speaker; a missing one is null", () => {
    const withSpk = parse({ type: "result", segmentId: "s1", isFinal: true, text: "x", startSec: 0, endSec: 1, speaker: 0 });
    const without = parse({ type: "result", segmentId: "s2", isFinal: true, text: "x", startSec: 0, endSec: 1 });
    expect(withSpk && withSpk.kind === "result" && withSpk.result.speaker).toBe(0);
    expect(without && without.kind === "result" && without.result.speaker).toBeNull();
  });

  it("an empty final is passed through (it deletes the segment downstream)", () => {
    const m = parse({ type: "result", segmentId: "s1", isFinal: true, text: "", startSec: 0, endSec: 1, speaker: null });
    expect(m && m.kind === "result" && m.result.text).toBe("");
  });

  it("finished, pong, error", () => {
    expect(parse({ type: "finished" })).toEqual({ kind: "finished" });
    expect(parse({ type: "pong" })).toEqual({ kind: "pong" });
    expect(parse({ type: "error", code: "BUSY", message: "full" })).toEqual({ kind: "error", code: "BUSY", message: "full" });
  });

  it.each([
    ["unknown type", { type: "mystery" }],
    ["no type", { hello: 1 }],
    ["result missing fields", { type: "result", segmentId: "s" }],
    ["result with string times", { type: "result", segmentId: "s", isFinal: true, text: "", startSec: "1", endSec: 2 }],
    ["error with unknown code", { type: "error", code: "WHAT", message: "" }],
    ["array", [1, 2]],
    ["null", null],
  ])("ignores %s", (_n, body) => {
    expect(parse(body)).toBeNull();
  });

  it("ignores text that is not JSON", () => {
    expect(parseServerMessage("not json", "mic")).toBeNull();
  });
});

describe("error mapping", () => {
  it("maps server error codes", () => {
    expect(mapServerError("AUTH_FAILED")).toBe("STT_TOKEN_FAILED");
    expect(mapServerError("BUSY")).toBe("STT_BUSY");
    expect(mapServerError("BAD_MESSAGE")).toBe("STT_CONNECTION_LOST");
    expect(mapServerError("INTERNAL")).toBe("STT_CONNECTION_LOST");
  });

  it("maps close codes", () => {
    expect(mapCloseCode(4401)).toBe("STT_TOKEN_FAILED");
    expect(mapCloseCode(4503)).toBe("STT_BUSY");
    expect(mapCloseCode(1006)).toBe("STT_CONNECTION_LOST");
  });
});
