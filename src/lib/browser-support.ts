import { AppError } from "@/lib/errors";

/** Plain facts about the browser, gathered once so the decision logic is a pure function. */
export interface SupportEnv {
  brands: string[]; // navigator.userAgentData.brands
  userAgent: string;
  hasAudioWorklet: boolean;
  hasGetUserMedia: boolean;
  hasGetDisplayMedia: boolean;
}

export interface SupportResult {
  supported: boolean;
  /** Short, user-facing reasons, empty when supported. */
  reasons: string[];
}

export function detectSupportEnv(): SupportEnv {
  const nav = typeof navigator === "undefined" ? undefined : navigator;
  const uaData = (nav as (Navigator & { userAgentData?: { brands?: { brand: string }[] } }) | undefined)?.userAgentData;
  return {
    brands: uaData?.brands?.map((b) => b.brand) ?? [],
    userAgent: nav?.userAgent ?? "",
    hasAudioWorklet: typeof AudioWorkletNode !== "undefined",
    hasGetUserMedia: typeof nav?.mediaDevices?.getUserMedia === "function",
    hasGetDisplayMedia: typeof nav?.mediaDevices?.getDisplayMedia === "function",
  };
}

/** Chrome, Edge and other Chromium browsers. Firefox and Safari (including every iOS browser) are not. */
export function isChromium(env: Pick<SupportEnv, "brands" | "userAgent">): boolean {
  if (env.brands.some((b) => b === "Chromium")) return true;
  return /\b(Chrome|Edg)\//.test(env.userAgent); // userAgentData is missing in some contexts
}

/**
 * `needsTab`: the recording will use tab audio (getDisplayMedia). Tab audio capture is a Chromium feature, so that
 * is the real reason for the Chrome / Edge requirement; mic-only recording would work more widely but is not supported.
 */
export function checkBrowserSupport(opts: { needsTab: boolean }, env: SupportEnv = detectSupportEnv()): SupportResult {
  const reasons: string[] = [];
  if (!isChromium(env)) reasons.push("Use desktop Chrome or Edge: other browsers can't capture tab audio.");
  if (!env.hasGetUserMedia) reasons.push("This browser can't access the microphone (is the page on HTTPS or localhost?).");
  if (!env.hasAudioWorklet) reasons.push("This browser has no AudioWorklet support.");
  if (opts.needsTab && !env.hasGetDisplayMedia) reasons.push("This browser can't share a tab.");
  return { supported: reasons.length === 0, reasons };
}

export function assertBrowserSupport(opts: { needsTab: boolean }, env?: SupportEnv): void {
  const result = checkBrowserSupport(opts, env);
  if (!result.supported) throw new AppError("UNSUPPORTED_BROWSER", { cause: new Error(result.reasons.join(" ")) });
}
