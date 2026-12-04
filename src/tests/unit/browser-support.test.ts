import { describe, expect, it } from "vitest";
import { assertBrowserSupport, checkBrowserSupport, isChromium, type SupportEnv } from "@/lib/browser-support";

const CHROME_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const FIREFOX_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0";
const SAFARI_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";

const env = (over: Partial<SupportEnv> = {}): SupportEnv => ({
  brands: ["Chromium", "Google Chrome"],
  userAgent: CHROME_UA,
  hasAudioWorklet: true,
  hasGetUserMedia: true,
  hasGetDisplayMedia: true,
  ...over,
});

describe("isChromium", () => {
  it("accepts Chrome and Edge by brand", () => {
    expect(isChromium({ brands: ["Chromium", "Microsoft Edge"], userAgent: "" })).toBe(true);
  });
  it("falls back to the user agent when brands are unavailable", () => {
    expect(isChromium({ brands: [], userAgent: CHROME_UA })).toBe(true);
    expect(isChromium({ brands: [], userAgent: CHROME_UA.replace("Chrome/140.0.0.0", "Chrome/140.0.0.0") + " Edg/140.0" })).toBe(true);
  });
  it("rejects Firefox and Safari", () => {
    expect(isChromium({ brands: [], userAgent: FIREFOX_UA })).toBe(false);
    expect(isChromium({ brands: [], userAgent: SAFARI_UA })).toBe(false);
  });
});

describe("checkBrowserSupport", () => {
  it("is supported on a capable Chromium browser, with or without tab capture", () => {
    expect(checkBrowserSupport({ needsTab: true }, env())).toEqual({ supported: true, reasons: [] });
    expect(checkBrowserSupport({ needsTab: false }, env())).toEqual({ supported: true, reasons: [] });
  });

  it("rejects Firefox with a reason that names Chrome or Edge", () => {
    const r = checkBrowserSupport({ needsTab: true }, env({ brands: [], userAgent: FIREFOX_UA }));
    expect(r.supported).toBe(false);
    expect(r.reasons.join(" ")).toMatch(/Chrome or Edge/);
  });

  it("requires getDisplayMedia only when the tab is used", () => {
    const e = env({ hasGetDisplayMedia: false });
    expect(checkBrowserSupport({ needsTab: false }, e).supported).toBe(true);
    expect(checkBrowserSupport({ needsTab: true }, e).supported).toBe(false);
  });

  it("requires AudioWorklet and getUserMedia, and lists every problem", () => {
    const r = checkBrowserSupport({ needsTab: false }, env({ hasAudioWorklet: false, hasGetUserMedia: false }));
    expect(r.supported).toBe(false);
    expect(r.reasons).toHaveLength(2);
  });
});

describe("assertBrowserSupport", () => {
  it("throws UNSUPPORTED_BROWSER when unsupported and nothing when fine", () => {
    expect(() => assertBrowserSupport({ needsTab: true }, env())).not.toThrow();
    expect(() => assertBrowserSupport({ needsTab: true }, env({ brands: [], userAgent: SAFARI_UA }))).toThrowError(
      expect.objectContaining({ code: "UNSUPPORTED_BROWSER" }),
    );
  });
});
