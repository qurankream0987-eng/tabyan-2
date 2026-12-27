/**
 * Hands the microphone over exactly as the device delivers it: 50 ms frames of PCM16 at the
 * context's own rate. Changing the rate is PcmRateConverter's work, which filters first.
 * `idle` reports render blocks that arrived with no microphone sound in them.
 */
export const PROCESSOR_SOURCE = `
class TabyanPcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frame = new Int16Array(Math.round(sampleRate / 20));
    this.index = 0;
    this.idle = 0;
    this.finishing = false;
    this.port.onmessage = (event) => {
      if (event.data && event.data.t === "flush") {
        this.finishing = true;
        if (this.index > 0) {
          const out = this.frame.slice(0, this.index);
          this.port.postMessage(out.buffer, [out.buffer]);
          this.index = 0;
        }
        this.port.postMessage({ t: "flushed" });
      }
    };
  }
  process(inputs) {
    if (this.finishing) return true;
    const input = inputs[0] && inputs[0][0];
    if (!input || input.length === 0) {
      this.idle += 1;
      return true;
    }
    for (let i = 0; i < input.length; i += 1) {
      const sample = Math.max(-1, Math.min(1, input[i] || 0));
      this.frame[this.index++] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
      if (this.index === this.frame.length) {
        const out = this.frame.buffer;
        this.port.postMessage(out, [out]);
        this.frame = new Int16Array(Math.round(sampleRate / 20));
        this.index = 0;
        if (this.idle > 0) {
          this.port.postMessage({ t: "idle", blocks: this.idle });
          this.idle = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor("tabyan-pcm", TabyanPcmProcessor);
`;
