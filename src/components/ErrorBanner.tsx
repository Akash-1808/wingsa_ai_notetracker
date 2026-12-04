"use client";

import { USER_MESSAGES, type AppError, type AppErrorCode } from "@/lib/errors";

/** What went wrong and what to do about it, from USER_MESSAGES (never raw exception text). */
export function ErrorBanner({
  errors,
  onDismiss,
  onRetry,
  retryLabel = "Try again",
}: {
  errors: AppError[];
  onDismiss?: (code: AppErrorCode) => void;
  /** Shown on SAVE_FAILED and NOTES_FAILED. */
  onRetry?: () => void;
  retryLabel?: string;
}) {
  if (errors.length === 0) return null;
  return (
    <div className="flex flex-col gap-2" role="alert" data-testid="errors">
      {errors.map((e) => {
        const msg = USER_MESSAGES[e.code];
        const retryable = onRetry && (e.code === "SAVE_FAILED" || e.code === "NOTES_FAILED");
        return (
          <div
            key={e.code}
            data-code={e.code}
            className={`flex items-start gap-3 rounded-lg border px-4 py-3 ${
              e.recoverable ? "border-amber-400 bg-amber-50" : "border-rose-400 bg-rose-50"
            }`}
          >
            <div className="flex-1">
              <p className="font-semibold text-zinc-950">{msg.title}</p>
              <p className="text-zinc-800">{msg.action}</p>
            </div>
            {retryable && (
              <button type="button" onClick={onRetry} className="rounded-md bg-zinc-900 px-3 py-1.5 font-semibold text-white">
                {retryLabel}
              </button>
            )}
            {onDismiss && (
              <button type="button" aria-label="Dismiss" onClick={() => onDismiss(e.code)} className="px-2 text-xl leading-none text-zinc-700">
                <i aria-hidden="true" className="ph ph-x" />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
