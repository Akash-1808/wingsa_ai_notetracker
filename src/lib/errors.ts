// One error type for everything the user can see. The UI renders USER_MESSAGES, never raw exception text.

export const APP_ERROR_CODES = [
  "UNSUPPORTED_BROWSER",
  "MIC_PERMISSION_DENIED",
  "MIC_NOT_FOUND",
  "TAB_PERMISSION_DENIED",
  "TAB_AUDIO_NOT_SHARED",
  "CAPTURE_ENDED",
  "DEVICE_CHANGED",
  "STT_TOKEN_FAILED",
  "STT_UNAVAILABLE",
  "STT_BUSY",
  "STT_CONNECTION_LOST",
  "STT_GAVE_UP",
  "SAVE_FAILED",
  "NOTES_FAILED",
  "REPLAY_LOAD_FAILED",
] as const;

export type AppErrorCode = (typeof APP_ERROR_CODES)[number];

export const USER_MESSAGES: Record<AppErrorCode, { title: string; action: string }> = {
  UNSUPPORTED_BROWSER: {
    title: "This browser can't record meetings",
    action: "Open this page in desktop Chrome or Edge.",
  },
  MIC_PERMISSION_DENIED: {
    title: "Microphone access was blocked",
    action: "Allow the microphone in the address bar, then press Record again.",
  },
  MIC_NOT_FOUND: {
    title: "No microphone found",
    action: "Plug in or enable a microphone, then try again.",
  },
  TAB_PERMISSION_DENIED: {
    title: "Tab sharing was cancelled",
    action: "Press Record again and pick the meeting tab.",
  },
  TAB_AUDIO_NOT_SHARED: {
    title: "The tab was shared without its audio",
    action: 'Press Record again, pick the tab, and tick "Share tab audio".',
  },
  CAPTURE_ENDED: {
    title: "Sharing stopped",
    action: "The transcript so far is kept. Press Stop to get your notes, or start a new recording.",
  },
  DEVICE_CHANGED: {
    title: "The microphone was unplugged or changed",
    action: "The transcript so far is kept. Press Stop to get your notes.",
  },
  STT_TOKEN_FAILED: {
    title: "Couldn't start live transcription",
    action: "Check your connection and press Record again.",
  },
  STT_UNAVAILABLE: {
    title: "The transcription service isn't reachable",
    action: "Check your connection, or try again in a moment.",
  },
  STT_BUSY: {
    title: "The transcription service is busy",
    action: "Wait a few seconds and press Record again.",
  },
  STT_CONNECTION_LOST: {
    title: "Connection lost, reconnecting",
    action: "Keep talking; the last few seconds are re-sent automatically.",
  },
  STT_GAVE_UP: {
    title: "Live transcription stopped",
    action: "The transcript so far is kept. Press Stop to get your notes.",
  },
  SAVE_FAILED: {
    title: "Couldn't save the transcript",
    action: "Your transcript is safe in this browser. Press Try again.",
  },
  NOTES_FAILED: {
    title: "Couldn't generate notes",
    action: "The full transcript is still available on the notes page.",
  },
  REPLAY_LOAD_FAILED: {
    title: "Couldn't load the sample audio",
    action: "Reload the page and try again.",
  },
};

// Errors that leave the recording usable (banner, keep going) vs. ones that abort a start.
const RECOVERABLE: ReadonlySet<AppErrorCode> = new Set([
  "CAPTURE_ENDED",
  "DEVICE_CHANGED",
  "STT_CONNECTION_LOST",
  "STT_GAVE_UP",
  "SAVE_FAILED",
  "NOTES_FAILED",
]);

export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly recoverable: boolean;

  constructor(code: AppErrorCode, options?: { cause?: unknown; recoverable?: boolean }) {
    super(USER_MESSAGES[code].title, options?.cause === undefined ? undefined : { cause: options.cause });
    this.name = "AppError";
    this.code = code;
    this.recoverable = options?.recoverable ?? RECOVERABLE.has(code);
  }
}

export function isAppError(e: unknown): e is AppError {
  return e instanceof AppError;
}
