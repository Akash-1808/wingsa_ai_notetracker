import { nanoid } from "nanoid";

// Meeting ids are the only access control (no login), so they must be unguessable: 21 URL-safe characters from
// nanoid's CSPRNG is ~126 bits. Anything that does not look like one is rejected before it reaches storage.

export const MEETING_ID_RE = /^[A-Za-z0-9_-]{21}$/;

export const newMeetingId = (): string => nanoid();

export const isMeetingId = (id: unknown): id is string => typeof id === "string" && MEETING_ID_RE.test(id);

export const newShortId = (): string => nanoid(10);
