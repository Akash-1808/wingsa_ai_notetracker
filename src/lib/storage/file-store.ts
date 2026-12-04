import "server-only";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { MeetingRecordSchema } from "@/types/schemas";
import type { MeetingRecord } from "@/types/shared";
import { isMeetingId } from "./ids";
import type { MeetingStore } from "./store";

/** One JSON file per meeting under `<dataDir>/meetings/`. Writes are atomic (temp file, then rename). */
export class FileMeetingStore implements MeetingStore {
  private readonly dir: string;
  private tmpCounter = 0;
  // Serializes read-modify-write per id inside this process.
  private tails = new Map<string, Promise<unknown>>();

  constructor(dataDir: string) {
    this.dir = path.resolve(dataDir, "meetings");
  }

  private fileFor(id: string): string {
    // `id` has been checked against the id pattern, so it cannot contain a path separator or "..".
    return path.join(this.dir, `${id}.json`);
  }

  private async write(record: MeetingRecord): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const target = this.fileFor(record.id);
    const tmp = `${target}.${process.pid}.${++this.tmpCounter}.tmp`;
    await writeFile(tmp, JSON.stringify(record), "utf8");
    await rename(tmp, target);
  }

  private serialized<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const run = (this.tails.get(id) ?? Promise.resolve()).then(fn, fn);
    this.tails.set(id, run.catch(() => undefined));
    return run;
  }

  async create(record: MeetingRecord): Promise<void> {
    if (!isMeetingId(record.id)) throw new Error("Invalid meeting id");
    if (await this.get(record.id)) throw new Error("Meeting already exists");
    await this.serialized(record.id, () => this.write(record));
  }

  async get(id: string): Promise<MeetingRecord | null> {
    if (!isMeetingId(id)) return null;
    let raw: string;
    try {
      raw = await readFile(this.fileFor(id), "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw e;
    }
    return MeetingRecordSchema.parse(JSON.parse(raw));
  }

  update(id: string, patch: Partial<Omit<MeetingRecord, "id">>): Promise<MeetingRecord | null> {
    if (!isMeetingId(id)) return Promise.resolve(null);
    return this.serialized(id, async () => {
      const current = await this.get(id);
      if (!current) return null;
      const next: MeetingRecord = { ...current, ...patch, id };
      await this.write(next);
      return next;
    });
  }
}
