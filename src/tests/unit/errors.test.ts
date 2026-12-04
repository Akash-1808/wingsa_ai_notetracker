import { describe, expect, it } from "vitest";
import { APP_ERROR_CODES, AppError, USER_MESSAGES, isAppError } from "@/lib/errors";

describe("AppError", () => {
  it("has a user message with a title and an action for every code", () => {
    for (const code of APP_ERROR_CODES) {
      expect(USER_MESSAGES[code].title.length, code).toBeGreaterThan(3);
      expect(USER_MESSAGES[code].action.length, code).toBeGreaterThan(3);
    }
    expect(Object.keys(USER_MESSAGES).sort()).toEqual([...APP_ERROR_CODES].sort());
  });

  it("carries its code, a readable message and the cause", () => {
    const cause = new Error("boom");
    const e = new AppError("TAB_AUDIO_NOT_SHARED", { cause });
    expect(e).toBeInstanceOf(Error);
    expect(isAppError(e)).toBe(true);
    expect(e.code).toBe("TAB_AUDIO_NOT_SHARED");
    expect(e.message).toBe(USER_MESSAGES.TAB_AUDIO_NOT_SHARED.title);
    expect(e.cause).toBe(cause);
    expect(isAppError(new Error("x"))).toBe(false);
  });

  it("marks errors that leave the recording usable as recoverable", () => {
    for (const code of ["CAPTURE_ENDED", "DEVICE_CHANGED", "STT_CONNECTION_LOST", "STT_GAVE_UP", "SAVE_FAILED"] as const) {
      expect(new AppError(code).recoverable, code).toBe(true);
    }
    for (const code of ["MIC_PERMISSION_DENIED", "TAB_AUDIO_NOT_SHARED", "UNSUPPORTED_BROWSER", "STT_BUSY"] as const) {
      expect(new AppError(code).recoverable, code).toBe(false);
    }
    expect(new AppError("STT_BUSY", { recoverable: true }).recoverable).toBe(true);
  });
});
