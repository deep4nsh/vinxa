class PCMProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = [];
    this.targetSampleRate = 16000;
    // Send ~100ms chunks at 16kHz = 1600 samples
    this.chunkSize = 1600;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const channelData = input[0];
    if (!channelData || channelData.length === 0) return true;

    // Calculate RMS for waveform visualization
    let sumSq = 0;
    for (let i = 0; i < channelData.length; i++) {
      sumSq += channelData[i] * channelData[i];
    }
    const rms = Math.sqrt(sumSq / channelData.length);

    // Downsample from AudioContext sampleRate to 16000 Hz
    const ratio = sampleRate / this.targetSampleRate;
    for (let i = 0; i < channelData.length; i += ratio) {
      const idx = Math.floor(i);
      const s = Math.max(-1, Math.min(1, channelData[idx]));
      this.buffer.push(s < 0 ? s * 0x8000 : s * 0x7fff);
    }

    if (this.buffer.length >= this.chunkSize) {
      const out = new Int16Array(this.buffer.splice(0, this.chunkSize));
      this.port.postMessage({ pcm16: out.buffer, rms }, [out.buffer]);
    }

    return true;
  }
}

registerProcessor('pcm-processor', PCMProcessor);
