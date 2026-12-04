import { describe, expect, it } from "vitest";
import { downsampleTo16k, TARGET_RATE } from "@/lib/audio/resample";
import { floatToPcm16, pcm16Bytes } from "@/lib/audio/pcm16";
import { frameToChunk } from "@/lib/audio/chunk";

function sine(freq: number, rate: number, seconds: number, amp = 0.8): Float32Array {
  const out = new Float32Array(Math.round(rate * seconds));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / rate);
  return out;
}
function peak(a: ArrayLike<number>): number {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i]));
  return m;
}
function zeroCrossings(a: Float32Array): number {
  let n = 0;
  for (let i = 1; i < a.length; i++) if (a[i - 1] < 0 !== a[i] < 0) n++;
  return n;
}

describe("downsampleTo16k", () => {
  it("48 kHz, 200 ms -> 3200 samples with the peak and pitch preserved", () => {
    const out = downsampleTo16k(sine(1000, 48000, 0.2), 48000);
    expect(out.length).toBe(3200);
    expect(Math.abs(peak(out) - 0.8) / 0.8).toBeLessThan(0.02);
    // 1 kHz for 200 ms = 200 cycles = ~400 zero crossings; resampling must not shift the pitch
    expect(Math.abs(zeroCrossings(out) - 400)).toBeLessThanOrEqual(2);
  });

  it("44.1 kHz, 200 ms -> 3200 +/- 1 samples", () => {
    const out = downsampleTo16k(sine(1000, 44100, 0.2), 44100);
    expect(Math.abs(out.length - 3200)).toBeLessThanOrEqual(1);
    expect(Math.abs(peak(out) - 0.8) / 0.8).toBeLessThan(0.03);
  });

  it("16 kHz passes through without a copy", () => {
    const input = sine(440, 16000, 0.2);
    expect(downsampleTo16k(input, 16000)).toBe(input);
  });

  it("attenuates content above the new Nyquist (8 kHz tone at 48 kHz)", () => {
    const out = downsampleTo16k(sine(10000, 48000, 0.2), 48000);
    expect(peak(out)).toBeLessThan(0.4); // far below the 0.8 input amplitude
  });

  it("handles short and empty frames", () => {
    expect(downsampleTo16k(new Float32Array(0), 48000).length).toBe(0);
    expect(downsampleTo16k(new Float32Array([0.5, 0.5, 0.5]), 48000).length).toBe(1);
  });

  it("upsamples (lower input rate) to the right length", () => {
    const out = downsampleTo16k(sine(200, 8000, 0.2), 8000);
    expect(out.length).toBe(3200);
    expect(peak(out)).toBeGreaterThan(0.7);
  });

  it("rejects an invalid rate", () => {
    expect(() => downsampleTo16k(new Float32Array(10), 0)).toThrow(RangeError);
    expect(TARGET_RATE).toBe(16000);
  });
});

describe("floatToPcm16", () => {
  it("maps the extremes and zero", () => {
    expect(Array.from(floatToPcm16(new Float32Array([1, -1, 0])))).toEqual([32767, -32768, 0]);
  });

  it("clamps out-of-range values", () => {
    expect(Array.from(floatToPcm16(new Float32Array([2, -2, 1.0001])))).toEqual([32767, -32768, 32767]);
  });

  it("maps NaN to silence and keeps the sign and rough size of small values", () => {
    const out = floatToPcm16(new Float32Array([NaN, 0.5, -0.5]));
    expect(out[0]).toBe(0);
    expect(out[1]).toBe(Math.round(0.5 * 0x7fff));
    expect(out[2]).toBe(-16384);
  });

  it("keeps the peak of a sine within 2% of full scale", () => {
    const out = floatToPcm16(sine(1000, 16000, 0.2, 1));
    expect(Math.abs(peak(out) - 32767) / 32767).toBeLessThan(0.02);
  });
});

describe("pcm16Bytes", () => {
  it("is little-endian", () => {
    expect(Array.from(pcm16Bytes(new Int16Array([1, -2, 0x1234])))).toEqual([1, 0, 0xfe, 0xff, 0x34, 0x12]);
  });
});

describe("frameToChunk", () => {
  it("tags the source and dates the chunk from its START", () => {
    const chunk = frameToChunk(sine(300, 48000, 0.2), 48000, "tab", 10_000);
    expect(chunk.source).toBe("tab");
    expect(chunk.pcm16.length).toBe(3200);
    expect(chunk.durationMs).toBeCloseTo(200, 5);
    expect(chunk.capturedAtMs).toBeCloseTo(9_800, 5);
  });

  it("successive chunks have increasing capturedAtMs", () => {
    const a = frameToChunk(new Float32Array(3200), 16000, "mic", 1_000);
    const b = frameToChunk(new Float32Array(3200), 16000, "mic", 1_200);
    expect(b.capturedAtMs).toBeGreaterThan(a.capturedAtMs);
    expect(b.capturedAtMs - a.capturedAtMs).toBeCloseTo(200, 5);
  });
});
