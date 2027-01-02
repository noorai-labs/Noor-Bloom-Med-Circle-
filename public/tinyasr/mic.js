/* global AudioWorkletProcessor, registerProcessor, sampleRate */
// Microphone audio as 16 kHz mono in 40 ms pieces. The resampling is from the official TinyASR web demo (Apache 2.0).
class BloomMic extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.time = 0;
    this.lastRaw = 0;
    this.lastSmooth = 0;
    this.out = [];
  }
  process(inputs) {
    const raw = inputs[0][0];
    if (!raw) return true;
    const n = raw.length;
    const smooth = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const before = i > 0 ? raw[i - 1] : this.lastRaw;
      const after = i + 1 < n ? raw[i + 1] : raw[i];
      smooth[i] = this.ratio >= 2 ? (before + raw[i] + after) / 3 : raw[i];
    }
    let t = this.time;
    while (t < n - 1) {
      const k = Math.floor(t);
      const a = k < 0 ? this.lastSmooth : smooth[k];
      this.out.push(a + (smooth[k + 1] - a) * (t - k));
      t += this.ratio;
    }
    this.time = t - n;
    this.lastRaw = raw[n - 1];
    this.lastSmooth = smooth[n - 1];
    if (this.out.length >= 640) {
      const piece = Float32Array.from(this.out);
      this.out = [];
      this.port.postMessage(piece, [piece.buffer]);
    }
    return true;
  }
}
registerProcessor("bloom-mic", BloomMic);
