// Runtime (zod) mirrors of the contracts in shared.ts. Used to validate API bodies, fixtures and stored records.
// Each schema is checked against its interface at compile time, so the two cannot drift silently.
import { z } from "zod";
import type {
  Highlight,
  MeetingNotes,
  MeetingRecord,
  ScriptedMeeting,
  SpeakerMap,
  TranscriptLine,
} from "./shared";

export const AudioSourceSchema = z.enum(["mic", "tab"]);

export const TranscriptLineSchema = z.object({
  id: z.string().min(1).max(64),
  source: AudioSourceSchema,
  speakerKey: z.string().min(1).max(64),
  speaker: z.string().min(1).max(100),
  startMs: z.number().nonnegative(),
  endMs: z.number().nonnegative(),
  text: z.string().max(5000),
  isFinal: z.boolean(),
  lagMs: z.number().optional(),
}) satisfies z.ZodType<TranscriptLine>;

export const SpeakerMapSchema = z.record(z.string(), z.string().max(100)) satisfies z.ZodType<SpeakerMap>;

export const HighlightSchema = z.object({
  id: z.string().min(1).max(64),
  timestampMs: z.number().nonnegative(),
  label: z.string().max(200).optional(),
}) satisfies z.ZodType<Highlight>;

const NoteRefShape = { lineId: z.string().min(1), timestampMs: z.number().nonnegative() };

export const MeetingNotesSchema = z.object({
  summary: z.string(),
  decisions: z.array(z.object({ text: z.string(), ...NoteRefShape })),
  actionItems: z.array(
    z.object({ task: z.string(), owner: z.string().nullable(), due: z.string().nullable(), ...NoteRefShape }),
  ),
}) satisfies z.ZodType<MeetingNotes>;

export const MeetingRecordSchema = z.object({
  id: z.string(),
  createdAt: z.string(),
  title: z.string(),
  durationMs: z.number().nonnegative(),
  transcript: z.array(TranscriptLineSchema),
  speakers: SpeakerMapSchema,
  highlights: z.array(HighlightSchema),
  status: z.enum(["pending", "ready", "transcript_only"]),
  notes: MeetingNotesSchema.nullable(),
  notesError: z.string().nullable(),
  timings: z.object({ summarizeMs: z.number().optional() }),
}) satisfies z.ZodType<MeetingRecord>;

export const ScriptedMeetingSchema = z.object({
  title: z.string(),
  speakers: z.object({ "0": z.string(), "1": z.string() }),
  lines: z.array(
    z.object({
      startSec: z.number().nonnegative(),
      endSec: z.number().positive(),
      speaker: z.union([z.literal(0), z.literal(1)]),
      text: z.string().min(1),
    }),
  ),
}) satisfies z.ZodType<ScriptedMeeting>;
