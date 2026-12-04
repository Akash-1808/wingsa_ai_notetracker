import "server-only";
import type { Env } from "@/lib/env";
import type { MeetingRecord } from "@/types/shared";

export interface MeetingStore {
  /** Saves a new record. The id must be a valid meeting id and not exist yet. */
  create(record: MeetingRecord): Promise<void>;
  /** The record, or null for an unknown or malformed id. Never throws for a bad id. */
  get(id: string): Promise<MeetingRecord | null>;
  /** Merges `patch` into the stored record and returns it; null if there is no such meeting. */
  update(id: string, patch: Partial<Omit<MeetingRecord, "id">>): Promise<MeetingRecord | null>;
}

let cached: { key: string; store: MeetingStore } | undefined;

/** The store the environment asks for, built once per process. */
export async function getStore(env: Env): Promise<MeetingStore> {
  const key = `${env.STORAGE}|${env.DATA_DIR}|${env.DATABASE_URL ?? ""}`;
  if (cached?.key === key) return cached.store;
  let store: MeetingStore;
  if (env.STORAGE === "postgres") {
    const { PgMeetingStore } = await import("./pg-store");
    store = await PgMeetingStore.connect(env.DATABASE_URL as string);
  } else {
    const { FileMeetingStore } = await import("./file-store");
    store = new FileMeetingStore(env.DATA_DIR);
  }
  cached = { key, store };
  return store;
}

/** Tests only. */
export function resetStoreCache(): void {
  cached = undefined;
}
