/** Float samples in [-1, 1] to signed 16-bit PCM. Out-of-range values are clamped, NaN becomes silence. */
export function floatToPcm16(input: Float32Array): Int16Array {
  const out = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const s = input[i];
    if (!(s === s)) continue; // NaN -> 0
    const c = s > 1 ? 1 : s < -1 ? -1 : s;
    out[i] = Math.round(c < 0 ? c * 0x8000 : c * 0x7fff);
  }
  return out;
}

/** The little-endian byte view of PCM16 that goes on the wire (stt-server reads `<i2`). */
export function pcm16Bytes(pcm: Int16Array): Uint8Array {
  const bytes = new Uint8Array(pcm.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < pcm.length; i++) view.setInt16(i * 2, pcm[i], true);
  return bytes;
}
