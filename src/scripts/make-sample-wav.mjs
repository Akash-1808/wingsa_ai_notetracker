// Writes a 60 s placeholder replay file: public/sample/meeting.wav (16 kHz, mono, 16-bit PCM).
// It is NOT speech: alternating "voices" (two fundamentals with harmonics and a syllable-rate wobble) with silent gaps,
// so the capture, VAD and replay plumbing can be exercised without the real file. Replace it with the organisers' sample
// (any format decodeAudioData reads) before testing real transcription.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const RATE = 16000;
const SECONDS = 60;
const out = resolve(dirname(fileURLToPath(import.meta.url)), "../public/sample/meeting.wav");

// [startSec, endSec, fundamentalHz]: roughly the shape of the scripted fixture (two speakers, 0.6-1.6 s gaps).
const bursts = [];
let t = 1;
for (let i = 0; t < SECONDS - 4; i++) {
  const len = 2.5 + ((i * 7) % 5) * 0.8; // 2.5 .. 5.7 s
  bursts.push([t, Math.min(t + len, SECONDS - 1), i % 2 === 0 ? 140 : 210]);
  t += len + 0.6 + (i % 3) * 0.5;
}

const samples = new Int16Array(RATE * SECONDS);
for (const [a, b, f0] of bursts) {
  for (let n = Math.floor(a * RATE); n < Math.floor(b * RATE); n++) {
    const s = n / RATE;
    const wobble = 0.55 + 0.45 * Math.sin(2 * Math.PI * 3.5 * s); // ~3.5 syllables per second
    const fade = Math.min(1, (s - a) / 0.05, (b - s) / 0.05); // 50 ms edges, no clicks
    let v = 0;
    for (let h = 1; h <= 5; h++) v += Math.sin(2 * Math.PI * f0 * h * s) / h;
    samples[n] = Math.round(Math.max(-1, Math.min(1, 0.35 * v * wobble * fade)) * 32767);
  }
}

const data = Buffer.from(samples.buffer);
const header = Buffer.alloc(44);
header.write("RIFF", 0);
header.writeUInt32LE(36 + data.length, 4);
header.write("WAVEfmt ", 8);
header.writeUInt32LE(16, 16); // fmt chunk size
header.writeUInt16LE(1, 20); // PCM
header.writeUInt16LE(1, 22); // mono
header.writeUInt32LE(RATE, 24);
header.writeUInt32LE(RATE * 2, 28); // byte rate
header.writeUInt16LE(2, 32); // block align
header.writeUInt16LE(16, 34); // bits per sample
header.write("data", 36);
header.writeUInt32LE(data.length, 40);

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, Buffer.concat([header, data]));
console.log(`wrote ${out} (${SECONDS} s, ${bursts.length} bursts, ${(44 + data.length) / 1024 | 0} KiB)`);
