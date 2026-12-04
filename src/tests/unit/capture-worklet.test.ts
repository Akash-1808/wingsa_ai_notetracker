import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// Runs the real worklet file against a stub AudioWorkletGlobalScope, so the batching logic is tested as shipped.
const SOURCE = readFileSync(resolve(__dirname, "../../public/worklets/capture-processor.js"), "utf8");

interface Posted {
  data: unknown;
}

function load(sampleRate: number) {
  let Registered: (new () => Processor) | undefined;
  class AudioWorkletProcessor {
    posted: Posted[] = [];
    port = {
      onmessage: null as null | ((e: { data: unknown }) => void),
      postMessage: (data: unknown) => this.posted.push({ data }),
    };
  }
  interface Processor extends AudioWorkletProcessor {
    process(inputs: Float32Array[][]): boolean;
    flush(): void;
  }
  new Function("AudioWorkletProcessor", "registerProcessor", "sampleRate", SOURCE)(
    AudioWorkletProcessor,
    (name: string, ctor: new () => Processor) => {
      expect(name).toBe("capture-processor");
      Registered = ctor;
    },
    sampleRate,
  );
  return new Registered!();
}

const block = (start: number, n = 128) => Float32Array.from({ length: n }, (_, i) => start + i);

describe("capture-processor worklet", () => {
  it("posts one ~200 ms frame at 16 kHz after 25 blocks (3200 samples)", () => {
    const p = load(16000);
    for (let i = 0; i < 24; i++) p.process([[block(i * 128)]]);
    expect(p.posted).toHaveLength(0);
    p.process([[block(24 * 128)]]);
    expect(p.posted).toHaveLength(1);
    const frame = p.posted[0].data as Float32Array;
    expect(frame).toBeInstanceOf(Float32Array);
    expect(frame.length).toBe(3200);
  });

  it("posts 9600-sample frames at 48 kHz and keeps samples in order with none lost", () => {
    const p = load(48000);
    for (let i = 0; i < 75 * 2; i++) p.process([[block(i * 128)]]);
    const frames = p.posted.map((m) => m.data as Float32Array);
    expect(frames).toHaveLength(2);
    expect(frames.every((f) => f.length === 9600)).toBe(true);
    const all = Float32Array.from(frames.flatMap((f) => Array.from(f)));
    for (let i = 0; i < all.length; i++) if (all[i] !== i) throw new Error(`sample ${i} is ${all[i]}`);
  });

  it("copies the input (the audio engine reuses its buffer)", () => {
    const p = load(16000);
    const reused = block(0);
    for (let i = 0; i < 25; i++) {
      reused.fill(i);
      p.process([[reused]]);
    }
    const frame = p.posted[0].data as Float32Array;
    expect(frame[0]).toBe(0);
    expect(frame[3199]).toBe(24);
  });

  it("flush posts the buffered tail, then 'flushed'", () => {
    const p = load(16000);
    for (let i = 0; i < 3; i++) p.process([[block(i * 128)]]);
    p.port.onmessage!({ data: "flush" });
    expect(p.posted).toHaveLength(2);
    expect((p.posted[0].data as Float32Array).length).toBe(384);
    expect(p.posted[1].data).toBe("flushed");
  });

  it("flush with nothing buffered only answers 'flushed'", () => {
    const p = load(16000);
    p.port.onmessage!({ data: "flush" });
    expect(p.posted.map((m) => m.data)).toEqual(["flushed"]);
  });

  it("stays alive and tolerates a missing or empty input", () => {
    const p = load(16000);
    expect(p.process([])).toBe(true);
    expect(p.process([[]])).toBe(true);
    expect(p.process([[block(0)]])).toBe(true);
  });
});
