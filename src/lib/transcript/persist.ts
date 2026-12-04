import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { AudioSource, Highlight, SpeakerMap, TranscriptLine } from "@/types/shared";
import type { TranscriptEngine } from "./engine";

// Browser-side safety net (plan 5.10): every final line, rename and highlight is written to IndexedDB as it happens,
// so a crash, a closed tab or a failed upload loses nothing. On the next visit an unfinished session can be turned
// into notes from what was saved, or discarded.

export type SessionStatus = "recording" | "stopped" | "submitted";

export interface SessionRow {
  id: string;
  startedAt: number; // epoch ms
  sources: AudioSource[];
  status: SessionStatus;
  meetingId?: string;
  speakers: SpeakerMap;
  highlights: Highlight[];
  durationMs?: number;
}

export type StoredLine = TranscriptLine & { sessionId: string };

interface NotesDB extends DBSchema {
  sessions: { key: string; value: SessionRow };
  lines: { key: [string, string]; value: StoredLine; indexes: { bySession: string } };
}

export const DB_NAME = "venxa-notes";
const DB_VERSION = 1;

export interface Persistence {
  startSession(row: Pick<SessionRow, "id" | "startedAt" | "sources">): Promise<void>;
  putLine(sessionId: string, line: TranscriptLine): Promise<void>;
  deleteLine(sessionId: string, lineId: string): Promise<void>;
  setSpeakers(sessionId: string, speakers: SpeakerMap): Promise<void>;
  addHighlight(sessionId: string, highlight: Highlight): Promise<void>;
  setStatus(sessionId: string, status: SessionStatus, extra?: { meetingId?: string; durationMs?: number }): Promise<void>;
  getSession(sessionId: string): Promise<SessionRow | undefined>;
  /** Final lines of a session, in time order. */
  getLines(sessionId: string): Promise<TranscriptLine[]>;
  /** The most recent session that never reached "submitted", or null. */
  findUnfinished(): Promise<SessionRow | null>;
  /** Delete a session and its lines. */
  discard(sessionId: string): Promise<void>;
  close(): void;
}

export async function openPersistence(dbName: string = DB_NAME): Promise<Persistence> {
  const db: IDBPDatabase<NotesDB> = await openDB<NotesDB>(dbName, DB_VERSION, {
    upgrade(d) {
      d.createObjectStore("sessions", { keyPath: "id" });
      const lines = d.createObjectStore("lines", { keyPath: ["sessionId", "id"] });
      lines.createIndex("bySession", "sessionId");
    },
  });

  async function update(sessionId: string, fn: (row: SessionRow) => void): Promise<void> {
    const tx = db.transaction("sessions", "readwrite");
    const row = await tx.store.get(sessionId);
    if (row) {
      fn(row);
      await tx.store.put(row);
    }
    await tx.done;
  }

  return {
    async startSession(row) {
      await db.put("sessions", { ...row, status: "recording", speakers: {}, highlights: [] });
    },
    async putLine(sessionId, line) {
      await db.put("lines", { ...line, sessionId });
    },
    async deleteLine(sessionId, lineId) {
      await db.delete("lines", [sessionId, lineId]);
    },
    setSpeakers: (sessionId, speakers) =>
      update(sessionId, (r) => {
        r.speakers = speakers;
      }),
    addHighlight: (sessionId, highlight) =>
      update(sessionId, (r) => {
        if (!r.highlights.some((h) => h.id === highlight.id)) r.highlights.push(highlight);
      }),
    setStatus: (sessionId, status, extra) =>
      update(sessionId, (r) => {
        r.status = status;
        if (extra?.meetingId !== undefined) r.meetingId = extra.meetingId;
        if (extra?.durationMs !== undefined) r.durationMs = extra.durationMs;
      }),
    getSession: (sessionId) => db.get("sessions", sessionId),
    async getLines(sessionId) {
      const rows = await db.getAllFromIndex("lines", "bySession", sessionId);
      return rows
        .map((row) => {
          const line: Partial<StoredLine> = { ...row };
          delete line.sessionId; // bookkeeping field, not part of a TranscriptLine
          return line as TranscriptLine;
        })
        .sort((a, b) => a.startMs - b.startMs);
    },
    async findUnfinished() {
      const all = await db.getAll("sessions");
      const open = all.filter((s) => s.status !== "submitted").sort((a, b) => b.startedAt - a.startedAt);
      return open[0] ?? null;
    },
    async discard(sessionId) {
      const tx = db.transaction(["sessions", "lines"], "readwrite");
      const keys = await tx.objectStore("lines").index("bySession").getAllKeys(sessionId);
      await Promise.all([...keys.map((k) => tx.objectStore("lines").delete(k)), tx.objectStore("sessions").delete(sessionId)]);
      await tx.done;
    },
    close: () => db.close(),
  };
}

/**
 * Mirrors an engine into a session's IndexedDB rows as things happen. Writes run one after another (so a rename
 * cannot overtake the line it follows). `onError` gets the first failure of each write; recording keeps going.
 * Returns a function that stops listening and resolves once pending writes have finished.
 */
export function attachPersistence(
  engine: TranscriptEngine,
  persistence: Persistence,
  sessionId: string,
  onError: (e: unknown) => void = () => {},
): () => Promise<void> {
  let chain: Promise<void> = Promise.resolve();
  const enqueue = (write: () => Promise<void>) => {
    chain = chain.then(write).catch(onError);
  };

  const offFinal = engine.onFinal((line) => enqueue(() => persistence.putLine(sessionId, line)));
  const offRemoved = engine.onRemoved((id) => enqueue(() => persistence.deleteLine(sessionId, id)));
  const offSpeakers = engine.onSpeakers(() => {
    const speakers = engine.getSpeakers();
    // a rename also changes the display name stored with each line; the speaker map is what restores it
    enqueue(() => persistence.setSpeakers(sessionId, speakers));
  });

  return async () => {
    offFinal();
    offRemoved();
    offSpeakers();
    await chain;
  };
}
