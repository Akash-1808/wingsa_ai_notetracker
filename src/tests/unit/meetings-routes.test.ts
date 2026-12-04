import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as createMeeting, MAX_LINES } from "@/app/api/meetings/route";
import { POST as summarizeMeeting } from "@/app/api/meetings/[id]/summarize/route";
import { scriptToTranscriptLines, fixtureSpeakerMap, scriptedMeeting } from "@/fixtures/transcriptStream";
import { resetEnvCache } from "@/lib/env";
import { MockNotesLlm } from "@/lib/notes/mock-llm";
import { NOTES_FAILED_MESSAGE, NO_SPEECH_MESSAGE } from "@/lib/notes/schema";
import { newMeetingId } from "@/lib/storage/ids";
import { getStore, resetStoreCache } from "@/lib/storage/store";
import { getEnv } from "@/lib/env";

let dataDir: string;

beforeEach(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), "venxa-routes-"));
  vi.stubEnv("DATA_DIR", dataDir);
  vi.stubEnv("STORAGE", "file");
  vi.stubEnv("LLM_PROVIDER", "mock");
  vi.stubEnv("PUBLIC_BASE_URL", "https://notes.example.com/");
  resetEnvCache();
  resetStoreCache();
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  resetEnvCache();
  resetStoreCache();
  await rm(dataDir, { recursive: true, force: true });
});

const goodBody = () => ({
  title: "Weekly sync",
  durationMs: 305_500,
  transcript: scriptToTranscriptLines(),
  speakers: fixtureSpeakerMap(),
  highlights: [{ id: "h1", timestampMs: 12_000, label: "important" }],
});

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost:3000/api/meetings", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const summarizeReq = (id: string) =>
  summarizeMeeting(new Request(`http://localhost:3000/api/meetings/${id}/summarize`, { method: "POST" }), {
    params: Promise.resolve({ id }),
  });

async function createOne(body: unknown = goodBody()) {
  const res = await createMeeting(post(body));
  return { res, json: (await res.json()) as { id: string; url: string } };
}

describe("POST /api/meetings", () => {
  it("201 with an id and a link on the public base URL", async () => {
    const { res, json } = await createOne();
    expect(res.status).toBe(201);
    expect(json.id).toMatch(/^[A-Za-z0-9_-]{21}$/);
    expect(json.url).toBe(`https://notes.example.com/n/${json.id}`);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("stores a pending record with the transcript, speakers and highlights", async () => {
    const { json } = await createOne();
    const rec = await (await getStore(getEnv())).get(json.id);
    expect(rec).toMatchObject({
      status: "pending",
      notes: null,
      title: "Weekly sync",
      durationMs: 305_500,
      speakers: fixtureSpeakerMap(),
      highlights: [{ id: "h1" }],
    });
    expect(rec?.transcript).toHaveLength(scriptedMeeting.lines.length);
  });

  it("a missing title gets a dated default", async () => {
    const noTitle: Partial<ReturnType<typeof goodBody>> = goodBody();
    delete noTitle.title;
    const { json } = await createOne(noTitle);
    const rec = await (await getStore(getEnv())).get(json.id);
    expect(rec?.title).toMatch(/^Meeting on \d{4}-\d{2}-\d{2}$/);
  });

  it.each([
    ["not json", "nope"],
    ["no transcript", { durationMs: 1, speakers: {}, highlights: [] }],
    ["negative duration", { ...goodBody(), durationMs: -1 }],
    ["an interim line", { ...goodBody(), transcript: [{ ...scriptToTranscriptLines()[0], isFinal: false }] }],
    ["a line with a long text", { ...goodBody(), transcript: [{ ...scriptToTranscriptLines()[0], text: "x".repeat(5001) }] }],
    ["a bad source", { ...goodBody(), transcript: [{ ...scriptToTranscriptLines()[0], source: "phone" }] }],
    ["too many lines", { ...goodBody(), transcript: Array.from({ length: MAX_LINES + 1 }, () => scriptToTranscriptLines()[0]) }],
    ["a long title", { ...goodBody(), title: "t".repeat(201) }],
  ])("400 for %s", async (_n, body) => {
    expect((await createMeeting(post(body))).status).toBe(400);
  });

  it("413 over 2 MB, by header or by actual size", async () => {
    expect((await createMeeting(post(goodBody(), { "content-length": String(3 * 1024 * 1024) }))).status).toBe(413);
    const big = { ...goodBody(), title: "x".repeat(10), pad: "y".repeat(2 * 1024 * 1024 + 10) };
    expect((await createMeeting(post(big))).status).toBe(413);
  });

  it("accepts exactly the maximum number of lines", async () => {
    const line = scriptToTranscriptLines()[0];
    const transcript = Array.from({ length: MAX_LINES }, (_, i) => ({ ...line, id: `l${i}`, text: "ok" }));
    expect((await createMeeting(post({ ...goodBody(), transcript }))).status).toBe(201);
  });

  it("500 without leaking values when the environment is invalid", async () => {
    vi.stubEnv("LLM_PROVIDER", "anthropic"); // no key
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    resetEnvCache();
    const res = await createMeeting(post(goodBody()));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "SERVER_MISCONFIGURED" });
  });
});

describe("POST /api/meetings/[id]/summarize", () => {
  it("persists generated highlights alongside the manual markers and includes them on repeated reads", async () => {
    const { json } = await createOne();
    const base = await new MockNotesLlm().generate(scriptToTranscriptLines());
    vi.spyOn(MockNotesLlm.prototype, "generate").mockResolvedValue({
      ...base, highlights: [{ label: "The decision", line: 2 }],
    });
    const out = await (await summarizeReq(json.id)).json();
    const record = await (await getStore(getEnv())).get(json.id);
    expect(out.highlights).toEqual(record?.highlights);
    expect(record?.highlights).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "h1" }),
      expect.objectContaining({ id: expect.stringMatching(/^ai-/), timestampMs: scriptToTranscriptLines()[1].startMs, label: "The decision" }),
    ]));
    expect((await (await summarizeReq(json.id)).json()).highlights).toEqual(out.highlights);
  });

  it("writes ready notes whose lineIds point at real transcript lines", async () => {
    const { json } = await createOne();
    const res = await summarizeReq(json.id);
    expect(res.status).toBe(200);
    const out = await res.json();
    expect(out.status).toBe("ready");
    expect(out.notes.decisions.length).toBeGreaterThanOrEqual(1);
    expect(out.notes.actionItems.length).toBeGreaterThanOrEqual(1);
    expect(out.summarizeMs).toBeGreaterThanOrEqual(0);

    const rec = await (await getStore(getEnv())).get(json.id);
    const ids = new Set(rec!.transcript.map((l) => l.id));
    expect(rec!.status).toBe("ready");
    for (const n of [...rec!.notes!.decisions, ...rec!.notes!.actionItems]) {
      expect(ids.has(n.lineId)).toBe(true);
      expect(rec!.transcript.find((l) => l.id === n.lineId)!.startMs).toBe(n.timestampMs);
    }
    expect(rec!.timings.summarizeMs).toBeGreaterThanOrEqual(0);
  });

  it("is idempotent once ready: the LLM is not called again", async () => {
    const { json } = await createOne();
    await summarizeReq(json.id);
    const spy = vi.spyOn(MockNotesLlm.prototype, "generate");
    const again = await summarizeReq(json.id);
    expect((await again.json()).status).toBe("ready");
    expect(spy).not.toHaveBeenCalled();
  });

  it("two simultaneous calls share one LLM run", async () => {
    const { json } = await createOne();
    const spy = vi.spyOn(MockNotesLlm.prototype, "generate");
    const [a, b] = await Promise.all([summarizeReq(json.id), summarizeReq(json.id)]);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(await a.json()).toEqual(await b.json());
  });

  it("an empty transcript is transcript_only with the no-speech message and no LLM call", async () => {
    const { json } = await createOne({ ...goodBody(), transcript: [] });
    const spy = vi.spyOn(MockNotesLlm.prototype, "generate");
    const out = await (await summarizeReq(json.id)).json();
    expect(spy).not.toHaveBeenCalled();
    expect(out).toMatchObject({ status: "transcript_only", notes: null, notesError: NO_SPEECH_MESSAGE });
  });

  it("when the LLM fails twice the record keeps its transcript and says so", async () => {
    const { json } = await createOne();
    vi.spyOn(MockNotesLlm.prototype, "generate").mockRejectedValue(new Error("down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const out = await (await summarizeReq(json.id)).json();
    expect(out).toMatchObject({ status: "transcript_only", notesError: NOTES_FAILED_MESSAGE });
    const rec = await (await getStore(getEnv())).get(json.id);
    expect(rec!.transcript).toHaveLength(scriptedMeeting.lines.length);
  });

  it("a transcript_only meeting can be retried and then becomes ready", async () => {
    const { json } = await createOne();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const spy = vi.spyOn(MockNotesLlm.prototype, "generate").mockRejectedValue(new Error("down"));
    expect((await (await summarizeReq(json.id)).json()).status).toBe("transcript_only");
    spy.mockRestore();
    const out = await (await summarizeReq(json.id)).json();
    expect(out.status).toBe("ready");
    expect(out.notesError).toBeNull();
  });

  it("404 for an unknown id and for a malformed one", async () => {
    expect((await summarizeReq(newMeetingId())).status).toBe(404);
    expect((await summarizeReq("../../etc/passwd")).status).toBe(404);
    expect((await summarizeReq("short")).status).toBe(404);
  });
});
