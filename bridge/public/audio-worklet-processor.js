// AudioWorkletProcessor: downsamples browser mic (typically 48 kHz) to 16 kHz Int16
// and emits exact 40 ms frames (640 samples = 1,280 bytes, 25 frames/sec) + VU level.
class Pcm16kWorkletProcessor extends AudioWorkletProcessor {
    constructor() {
        super();
        this.targetRate = 16000;
        this.frameSamples = 640; // 40 ms @ 16 kHz
        this.outBuf = new Int16Array(this.frameSamples);
        this.outIdx = 0;
        this.srcPhase = 0;
        this.lastSample = 0;
        this.peakHold = 0;
        this.vuTick = 0;
    }

    process(inputs) {
        const input = inputs[0];
        if (!input || input.length === 0) return true;
        const ch = input[0];
        if (!ch || ch.length === 0) return true;

        const ratio = sampleRate / this.targetRate;

        for (let i = 0; i < ch.length; i++) {
            const cur = ch[i];
            const absVal = cur < 0 ? -cur : cur;
            if (absVal > this.peakHold) this.peakHold = absVal;
        }

        // Linear interpolation resampler from AudioContext sampleRate -> 16 kHz
        while (this.srcPhase < ch.length) {
            const idx0 = Math.floor(this.srcPhase);
            const frac = this.srcPhase - idx0;
            const s0 = idx0 >= 0 ? ch[idx0] : this.lastSample;
            const s1 = idx0 + 1 < ch.length ? ch[idx0 + 1] : ch[ch.length - 1];
            const interp = s0 + (s1 - s0) * frac;

            const clamped = Math.max(-1, Math.min(1, interp));
            this.outBuf[this.outIdx++] = Math.round(clamped * 32767);

            if (this.outIdx >= this.frameSamples) {
                const copy = new Int16Array(this.outBuf);
                this.port.postMessage({ type: 'frame', buffer: copy.buffer, vu: this.peakHold }, [copy.buffer]);
                this.outIdx = 0;
                this.peakHold = 0;
            }

            this.srcPhase += ratio;
        }

        this.srcPhase -= ch.length;
        this.lastSample = ch[ch.length - 1];
        return true;
    }
}

registerProcessor('pcm16k-worklet', Pcm16kWorkletProcessor);
