export const TARGET_RATE = 16000;

/**
 * Brings a mono float frame to 16 kHz.
 *
 * - Same rate: returns the input untouched (no copy).
 * - Higher rate: box filter. Each output sample is the average of the input samples under its window, with fractional
 *   weights at the edges, so 44.1 kHz works as well as 48 kHz. This also low-passes enough to avoid harsh aliasing of
 *   speech.
 * - Lower rate (rare): the same windows are shorter than one sample, which degrades to a nearest/linear hold. Fine for
 *   speech; browsers do not normally hand us less than 16 kHz.
 *
 * Stateless per frame. The tiny discontinuity at frame edges is inaudible and irrelevant to speech recognition.
 */
export function downsampleTo16k(input: Float32Array, inRate: number): Float32Array {
  if (!(inRate > 0)) throw new RangeError(`invalid sample rate: ${inRate}`);
  if (inRate === TARGET_RATE) return input;

  const ratio = inRate / TARGET_RATE;
  const outLength = Math.round(input.length / ratio);
  const out = new Float32Array(outLength);

  for (let i = 0; i < outLength; i++) {
    const start = i * ratio;
    const end = Math.min((i + 1) * ratio, input.length);
    let sum = 0;
    let weight = 0;
    for (let j = Math.floor(start); j < end; j++) {
      const w = Math.min(end, j + 1) - Math.max(start, j);
      sum += input[j] * w;
      weight += w;
    }
    out[i] = weight > 0 ? sum / weight : 0;
  }
  return out;
}
