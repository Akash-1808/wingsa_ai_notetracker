// AudioWorklet: batches the audio thread's 128-sample blocks into ~200 ms mono Float32 frames and posts them to the
// main thread. No resampling or PCM conversion here: those live in lib/audio (resample.ts, pcm16.ts) where they are
// unit tested. The context normally runs at 16 kHz (see webaudio.ts); if the browser refuses, frames arrive at the
// context rate and the main thread downsamples.
//
// Messages out: Float32Array frames (transferred), and the string "flushed" after a flush request.
// Messages in:  "flush" posts whatever is buffered (the tail of the last 200 ms), then "flushed".
class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frames = [];
    this.length = 0;
    this.target = Math.round(sampleRate * 0.2); // ~200 ms at the context rate
    this.port.onmessage = (event) => {
      if (event.data === "flush") {
        this.flush();
        this.port.postMessage("flushed");
      }
    };
  }

  flush() {
    if (this.length === 0) return;
    const out = new Float32Array(this.length);
    let offset = 0;
    for (const f of this.frames) {
      out.set(f, offset);
      offset += f.length;
    }
    this.frames = [];
    this.length = 0;
    this.port.postMessage(out, [out.buffer]);
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0]; // the node is mono (channelCount 1, explicit)
    if (channel) {
      this.frames.push(channel.slice()); // the engine reuses `channel`, so copy
      this.length += channel.length;
      if (this.length >= this.target) this.flush();
    }
    return true; // keep the node alive until it is disconnected
  }
}

registerProcessor("capture-processor", CaptureProcessor);
