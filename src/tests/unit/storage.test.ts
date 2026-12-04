import { mkdtemp, readdir, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isMeetingId, MEETING_ID_RE, newMeetingId } from "@/lib/storage/ids";
import { FileMeetingStore } from "@/lib/storage/file-store";
import type { MeetingRecord } from "@/types/shared";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "venxa-store-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const record = (id = newMeetingId()): MeetingRecord => ({
  id,
  createdAt: "2026-12-04T10:00:00.000Z",
  title: "Weekly sync",
  durationMs: 61_000,
  transcript: [
    { id: "l1", source: "mic", speakerKey: "spk:0", speaker: "Asha", startMs: 0, endMs: 2000, text: "Hello", isFinal: true },
  ],
  speakers: { "spk:0": "Asha" },
  highlights: [{ id: "h1", timestampMs: 500, label: "x" }],
  status: "pending",
  notes: null,
  notesError: null,
  timings: {},
});

describe("ids", () => {
  it("newMeetingId is 21 URL-safe characters and unique", () => {
    const ids = new Set(Array.from({ length: 200 }, newMeetingId));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(id).toMatch(MEETING_ID_RE);
  });

  it.each(["", "short", "a".repeat(20), "a".repeat(22), "../../etc/passwd".padEnd(21, "x"), `${"a".repeat(20)}/`, `${"a".repeat(20)} `, "a".repeat(20) + "."])(
    "rejects %j",
    (bad) => expect(isMeetingId(bad)).toBe(false),
  );

  it("rejects non-strings", () => {
    expect(isMeetingId(undefined)).toBe(false);
    expect(isMeetingId(123)).toBe(false);
  });
});

describe("FileMeetingStore", () => {
  it("create then get returns the same record", async () => {
    const s = new FileMeetingStore(dir);
    const r = record();
    await s.create(r);
    expect(await s.get(r.id)).toEqual(r);
  });

  it("an unknown id is null", async () => {
    expect(await new FileMeetingStore(dir).get(newMeetingId())).toBeNull();
  });

  it("a malformed id (including path tricks) is null and never touches the disk", async () => {
    const s = new FileMeetingStore(dir);
    await mkdir(path.join(dir, "meetings"), { recursive: true });
    await writeFile(path.join(dir, "secret.json"), "{}");
    for (const bad of ["../secret", "..\\secret", "x", "", "a".repeat(21) + "/..", "/etc/passwd"]) {
      expect(await s.get(bad)).toBeNull();
      expect(await s.update(bad, { title: "x" })).toBeNull();
    }
  });

  it("create refuses a bad id and a duplicate", async () => {
    const s = new FileMeetingStore(dir);
    await expect(s.create(record("bad"))).rejects.toThrow("Invalid meeting id");
    const r = record();
    await s.create(r);
    await expect(s.create(r)).rejects.toThrow("already exists");
  });

  it("update merges the patch, keeps the id, and persists", async () => {
    const s = new FileMeetingStore(dir);
    const r = record();
    await s.create(r);
    const next = await s.update(r.id, { status: "transcript_only", notesError: "nope", id: "ignored" } as never);
    expect(next).toMatchObject({ id: r.id, status: "transcript_only", notesError: "nope", title: "Weekly sync" });
    expect(await s.get(r.id)).toEqual(next);
    expect(await s.update(newMeetingId(), { title: "x" })).toBeNull();
  });

  it("concurrent updates all land (none overwrites another)", async () => {
    const s = new FileMeetingStore(dir);
    const r = record();
    await s.create(r);
    await Promise.all([
      s.update(r.id, { title: "T" }),
      s.update(r.id, { durationMs: 5 }),
      s.update(r.id, { notesError: "E" }),
    ]);
    expect(await s.get(r.id)).toMatchObject({ title: "T", durationMs: 5, notesError: "E" });
  });

  it("leaves no temp files behind", async () => {
    const s = new FileMeetingStore(dir);
    const r = record();
    await s.create(r);
    await s.update(r.id, { title: "again" });
    expect(await readdir(path.join(dir, "meetings"))).toEqual([`${r.id}.json`]);
  });

  it("data survives a new store instance (a restart)", async () => {
    const r = record();
    await new FileMeetingStore(dir).create(r);
    expect(await new FileMeetingStore(dir).get(r.id)).toEqual(r);
  });
});
