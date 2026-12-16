export const TARGET_SAMPLE_RATE = 16000;

/**
 * Parse a WAV buffer into normalized Float32 mono samples + source sampleRate.
 */
export function parseWavToFloat32Mono(wavBuf) {
    if (!Buffer.isBuffer(wavBuf) || wavBuf.length < 44) {
        throw new Error('Invalid WAV buffer');
    }
    if (wavBuf.toString('ascii', 0, 4) !== 'RIFF' || wavBuf.toString('ascii', 8, 12) !== 'WAVE') {
        throw new Error('Not a RIFF/WAVE file');
    }

    let offset = 12;
    let audioFormat = 1;
    let channels = 1;
    let sampleRate = TARGET_SAMPLE_RATE;
    let bitsPerSample = 16;
    let dataBuf = null;

    while (offset + 8 <= wavBuf.length) {
        const chunkId = wavBuf.toString('ascii', offset, offset + 4);
        const chunkSize = wavBuf.readUInt32LE(offset + 4);
        const bodyStart = offset + 8;
        const bodyEnd = Math.min(bodyStart + chunkSize, wavBuf.length);

        if (chunkId === 'fmt ' && chunkSize >= 16) {
            audioFormat = wavBuf.readUInt16LE(bodyStart);
            channels = wavBuf.readUInt16LE(bodyStart + 2);
            sampleRate = wavBuf.readUInt32LE(bodyStart + 4);
            bitsPerSample = wavBuf.readUInt16LE(bodyStart + 14);
        } else if (chunkId === 'data') {
            dataBuf = wavBuf.subarray(bodyStart, bodyEnd);
            break;
        }
        offset = bodyStart + chunkSize + (chunkSize & 1);
    }

    if (!dataBuf || dataBuf.length === 0) {
        throw new Error('WAV missing data chunk');
    }
    if (channels < 1 || channels > 8) {
        throw new Error(`Unsupported channel count: ${channels}`);
    }

    const bytesPerSample = bitsPerSample / 8;
    const frameCount = Math.floor(dataBuf.length / (bytesPerSample * channels));
    const mono = new Float32Array(frameCount);

    for (let i = 0; i < frameCount; i++) {
        let sum = 0;
        for (let ch = 0; ch < channels; ch++) {
            const p = (i * channels + ch) * bytesPerSample;
            let val = 0;
            if (audioFormat === 3 && bitsPerSample === 32) {
                val = dataBuf.readFloatLE(p);
            } else if (bitsPerSample === 16) {
                val = dataBuf.readInt16LE(p) / 32768;
            } else if (bitsPerSample === 8) {
                val = (dataBuf.readUInt8(p) - 128) / 128;
            } else if (bitsPerSample === 24) {
                const b0 = dataBuf[p];
                const b1 = dataBuf[p + 1];
                const b2 = dataBuf[p + 2];
                let raw = (b2 << 16) | (b1 << 8) | b0;
                if (raw & 0x800000) raw |= ~0xffffff;
                val = raw / 8388608;
            } else if (bitsPerSample === 32) {
                val = dataBuf.readInt32LE(p) / 2147483648;
            } else {
                throw new Error(`Unsupported WAV bit depth: ${bitsPerSample}`);
            }
            sum += val;
        }
        mono[i] = sum / channels;
    }

    return { sampleRate, samples: mono };
}

/**
 * Resample Float32 mono audio to 16 kHz, normalize volume safely, and output
 * 16 kHz 16-bit signed little-endian mono PCM Buffer.
 */
export function normalizeAndResampleTo16kPcm(samples, srcSampleRate, { normalize = true } = {}) {
    if (!(samples instanceof Float32Array) || samples.length === 0) {
        return Buffer.alloc(0);
    }

    const outLen = Math.max(1, Math.round((samples.length * TARGET_SAMPLE_RATE) / srcSampleRate));
    const resampled = new Float32Array(outLen);

    if (srcSampleRate === TARGET_SAMPLE_RATE) {
        resampled.set(samples);
    } else {
        const ratio = srcSampleRate / TARGET_SAMPLE_RATE;
        for (let i = 0; i < outLen; i++) {
            const srcPos = i * ratio;
            const i0 = Math.floor(srcPos);
            const i1 = Math.min(samples.length - 1, i0 + 1);
            const frac = srcPos - i0;
            resampled[i] = samples[i0] * (1 - frac) + samples[i1] * frac;
        }
    }

    // Remove DC offset
    let mean = 0;
    for (let i = 0; i < outLen; i++) mean += resampled[i];
    mean /= outLen;
    for (let i = 0; i < outLen; i++) resampled[i] -= mean;

    let gain = 1.0;
    if (normalize) {
        let peak = 0;
        let sqSum = 0;
        for (let i = 0; i < outLen; i++) {
            const a = Math.abs(resampled[i]);
            if (a > peak) peak = a;
            sqSum += resampled[i] * resampled[i];
        }
        const rms = Math.sqrt(sqSum / outLen);
        if (peak > 0.005) {
            const targetByRms = rms > 0.002 ? 0.22 / rms : 8.0;
            const maxNoClip = 0.88 / peak;
            gain = Math.min(8.0, Math.min(targetByRms, maxNoClip));
        }
    }

    const out = Buffer.allocUnsafe(outLen * 2);
    for (let i = 0; i < outLen; i++) {
        let s = resampled[i] * gain;
        // Soft-knee limiter
        if (s > 0.95) s = 0.95;
        if (s < -0.95) s = -0.95;
        const i16 = Math.max(-32768, Math.min(32767, Math.round(s * 32767)));
        out.writeInt16LE(i16, i * 2);
    }
    return out;
}

/**
 * Synthesize a crisp 16 kHz 16-bit LE mono PCM Ting-Tong chime.
 */
export function generateTingTongPcm() {
    const totalSamples = Math.floor(TARGET_SAMPLE_RATE * 0.72);
    const splitSample = Math.floor(TARGET_SAMPLE_RATE * 0.26);
    const buf = Buffer.allocUnsafe(totalSamples * 2);

    for (let i = 0; i < totalSamples; i++) {
        const first = i < splitSample;
        const freq = first ? 659.25 : 523.25;
        const localIdx = first ? i : i - splitSample;
        const localLen = first ? splitSample : totalSamples - splitSample;
        const tSec = localIdx / TARGET_SAMPLE_RATE;
        const tNorm = localIdx / localLen;
        const attack = localIdx < 160 ? localIdx / 160 : 1.0;
        const env = attack * Math.exp(-4.0 * tNorm);
        const wave = 0.86 * Math.sin(2 * Math.PI * freq * tSec) +
                     0.14 * Math.sin(2 * Math.PI * freq * 2 * tSec) * Math.exp(-7.0 * tNorm);
        const val = Math.round(wave * env * 22000);
        buf.writeInt16LE(Math.max(-32768, Math.min(32767, val)), i * 2);
    }
    return buf;
}

/**
 * Insert silent gap (in ms) as 16 kHz 16-bit LE mono PCM.
 */
export function silencePcm(ms) {
    const samples = Math.max(0, Math.round((TARGET_SAMPLE_RATE * ms) / 1000));
    return Buffer.alloc(samples * 2);
}
