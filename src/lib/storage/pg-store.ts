import "server-only";
import postgres from "postgres";
import { MeetingRecordSchema } from "@/types/schemas";
import type { MeetingRecord } from "@/types/shared";
import { isMeetingId } from "./ids";
import type { MeetingStore } from "./store";

type Sql = postgres.Sql;

/**
 * Postgres storage: one row per meeting, the record as JSONB. For deployments where the filesystem is not durable.
 * Not exercised by the unit tests (they need a database): try it with `STORAGE=postgres` against a real database
 * before relying on it.
 */
export class PgMeetingStore implements MeetingStore {
  private constructor(private readonly sql: Sql) {}

  static async connect(url: string, sql: Sql = postgres(url, { max: 5, idle_timeout: 20 })): Promise<PgMeetingStore> {
    await sql`create table if not exists meetings (
      id text primary key,
      created_at timestamptz not null default now(),
      record jsonb not null
    )`;
    return new PgMeetingStore(sql);
  }

  async create(record: MeetingRecord): Promise<void> {
    if (!isMeetingId(record.id)) throw new Error("Invalid meeting id");
    await this.sql`insert into meetings (id, record) values (${record.id}, ${this.sql.json(record as never)})`;
  }

  async get(id: string): Promise<MeetingRecord | null> {
    if (!isMeetingId(id)) return null;
    const rows = await this.sql`select record from meetings where id = ${id}`;
    return rows.length === 0 ? null : MeetingRecordSchema.parse(rows[0].record);
  }

  async update(id: string, patch: Partial<Omit<MeetingRecord, "id">>): Promise<MeetingRecord | null> {
    if (!isMeetingId(id)) return null;
    return this.sql.begin(async (tx) => {
      const rows = await tx`select record from meetings where id = ${id} for update`;
      if (rows.length === 0) return null;
      const next: MeetingRecord = { ...MeetingRecordSchema.parse(rows[0].record), ...patch, id };
      await tx`update meetings set record = ${tx.json(next as never)} where id = ${id}`;
      return next;
    }) as Promise<MeetingRecord | null>;
  }
}
