"use client";

import { useSyncExternalStore } from "react";
import { checkBrowserSupport, type SupportResult } from "@/lib/browser-support";

// The server cannot see the browser, so it renders "supported" and the client corrects it right after hydration.
// (Deciding during render would make the server HTML and the first client render differ: React error #418.)
const SERVER_RESULT: SupportResult = { supported: true, reasons: [] };
const cache = new Map<boolean, SupportResult>();
const noopSubscribe = () => () => {};

export function useBrowserSupport(needsTab: boolean): SupportResult {
  return useSyncExternalStore(
    noopSubscribe,
    () => {
      let r = cache.get(needsTab);
      if (!r) {
        r = checkBrowserSupport({ needsTab });
        cache.set(needsTab, r); // a stable object: getSnapshot must return the same value until something changes
      }
      return r;
    },
    () => SERVER_RESULT,
  );
}
