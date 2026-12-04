class PCMProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = [];
    this.targetSampleRate = 16000;
    // Send ~100ms chunks at 16kHz = 1600 samples
    this.chunkSize = 1600;
    this.phase = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;

    // Mix down to mono if multiple channels are present
    const ch0 = input[0];
    if (!ch0 || ch0.length === 0) return true;
    const ch1 = input.length > 1 ? input[1] : null;
    const len = ch0.length;

    let sumSq = 0;
    for (let i = 0; i < len; i++) {
      const s = ch1 ? (ch0[i] + ch1[i]) * 0.5 : ch0[i];
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / len);

    const ratio = sampleRate / this.targetSampleRate;
    if (Math.abs(ratio - 1) < 0.01) {
      for (let i = 0; i < len; i++) {
        const s = ch1 ? (ch0[i] + ch1[i]) * 0.5 : ch0[i];
        const clamped = Math.max(-1, Math.min(1, s));
        this.buffer.push(clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff);
      }
    } else {
      // Anti-aliased persistent-phase resampling to 16kHz
      let pos = this.phase;
      while (pos < len) {
        const start = Math.floor(pos);
        const end = Math.min(len, Math.ceil(pos + ratio));
        let acc = 0;
        let count = 0;
        for (let j = start; j < end; j++) {
          acc += ch1 ? (ch0[j] + ch1[j]) * 0.5 : ch0[j];
          count++;
        }
        const s = count > 0 ? acc / count : ch0[start];
        const clamped = Math.max(-1, Math.min(1, s));
        this.buffer.push(clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff);
        pos += ratio;
      }
      this.phase = pos - len;
    }

    while (this.buffer.length >= this.chunkSize) {
      const out = new Int16Array(this.buffer.splice(0, this.chunkSize));
      this.port.postMessage({ pcm16: out.buffer, rms }, [out.buffer]);
    }

    return true;
  }
}

registerProcessor('pcm-processor', PCMProcessor);
