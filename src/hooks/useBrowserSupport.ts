"use client";

import { useSyncExternalStore } from "react";
import { checkBrowserSupport } from "@/lib/browser-support";

const subscribe = () => () => {};
const clientSnapshot = () => true;
const serverSnapshot = () => false;

export function useBrowserSupport(needsTab: boolean) {
  const hydrated = useSyncExternalStore(subscribe, clientSnapshot, serverSnapshot);
  return hydrated ? checkBrowserSupport({ needsTab }) : null;
}
