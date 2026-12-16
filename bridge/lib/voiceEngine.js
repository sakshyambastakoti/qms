import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
    TARGET_SAMPLE_RATE,
    parseWavToFloat32Mono,
    normalizeAndResampleTo16kPcm,
    generateTingTongPcm,
    silencePcm
} from './pcmUtils.js';

const execFileAsync = promisify(execFile);

const VOICES_DIR = path.resolve(import.meta.dirname, '..', 'voices');
const PIPER_BIN = path.resolve(import.meta.dirname, '..', 'piper', process.platform === 'win32' ? 'piper.exe' : 'piper');

const VOICE_METADATA = {
    'en-female': { id: 'en-female', label: 'English (Female)', lang: 'en', sapiGender: 'Female' },
    'en-male':   { id: 'en-male',   label: 'English (Male)',   lang: 'en', sapiGender: 'Male' },
    'np-female': { id: 'np-female', label: 'Nepali (Studio)',  lang: 'np', sapiGender: 'Female' }
};

export class VoiceEngine {
    constructor() {
        this.clipCache = new Map(); // voiceId -> Map<clipName, Buffer>
        this.chimePcm = generateTingTongPcm();
    }

    ensureDirs() {
        if (!fs.existsSync(VOICES_DIR)) {
            fs.mkdirSync(VOICES_DIR, { recursive: true });
        }
        for (const id of Object.keys(VOICE_METADATA)) {
            const dir = path.join(VOICES_DIR, id);
            if (!fs.existsSync(dir)) {
                fs.mkdirSync(dir, { recursive: true });
            }
        }
    }

    listVoices() {
        this.ensureDirs();
        const entries = fs.readdirSync(VOICES_DIR, { withFileTypes: true }).filter(d => d.isDirectory());
        return entries.map(d => {
            const dir = path.join(VOICES_DIR, d.name);
            const files = fs.readdirSync(dir);
            const hasOnnx = files.some(f => f.endsWith('.onnx')) && fs.existsSync(PIPER_BIN);
            const pcmCount = files.filter(f => f.endsWith('.pcm') || f.endsWith('.wav')).length;
            const meta = VOICE_METADATA[d.name] || { id: d.name, label: d.name, lang: 'en' };
            return {
                id: d.name,
                label: meta.label,
                lang: meta.lang,
                hasPiper: hasOnnx,
                clipCount: pcmCount,
                ready: hasOnnx || pcmCount > 0 || (process.platform === 'win32' && meta.lang === 'en')
            };
        });
    }

    clearCache() {
        this.clipCache.clear();
    }

    loadClip(voiceId, clipName) {
        if (!this.clipCache.has(voiceId)) {
            this.clipCache.set(voiceId, new Map());
        }
        const vCache = this.clipCache.get(voiceId);
        if (vCache.has(clipName)) {
            return vCache.get(clipName);
        }

        const dir = path.join(VOICES_DIR, voiceId);
        const pcmPath = path.join(dir, `${clipName}.pcm`);
        const wavPath = path.join(dir, `${clipName}.wav`);

        let buf = null;
        if (fs.existsSync(pcmPath)) {
            buf = fs.readFileSync(pcmPath);
        } else if (fs.existsSync(wavPath)) {
            const wav = fs.readFileSync(wavPath);
            const parsed = parseWavToFloat32Mono(wav);
            buf = normalizeAndResampleTo16kPcm(parsed.samples, parsed.sampleRate, { normalize: true });
        }

        vCache.set(clipName, buf);
        return buf;
    }

    hasClip(voiceId, clipName) {
        return this.loadClip(voiceId, clipName) !== null;
    }

    decomposeNumber(num, voiceId, lang) {
        const clips = [];
        const n = Number(num);
        if (!Number.isFinite(n) || n < 0 || n > 9999) return clips;

        // Exact file check first (ideal for Nepali 0..99 or pre-rendered 100..900)
        if (this.hasClip(voiceId, String(n))) {
            clips.push(String(n));
            return clips;
        }

        let rem = n;
        if (rem >= 1000) {
            const th = Math.floor(rem / 1000);
            if (this.hasClip(voiceId, String(th * 1000))) {
                clips.push(String(th * 1000));
            } else if (this.hasClip(voiceId, '1000') || this.hasClip(voiceId, 'thousand')) {
                clips.push(...this.decomposeNumber(th, voiceId, lang));
                clips.push(this.hasClip(voiceId, 'thousand') ? 'thousand' : '1000');
            }
            rem %= 1000;
        }

        if (rem >= 100) {
            const h = Math.floor(rem / 100);
            const hExact = String(h * 100);
            if (this.hasClip(voiceId, hExact)) {
                clips.push(hExact);
            } else {
                clips.push(String(h));
                if (this.hasClip(voiceId, 'hundred')) clips.push('hundred');
            }
            rem %= 100;
        }

        if (rem > 0) {
            if (this.hasClip(voiceId, String(rem))) {
                clips.push(String(rem));
            } else if (rem >= 20) {
                const tens = Math.floor(rem / 10) * 10;
                const ones = rem % 10;
                if (this.hasClip(voiceId, String(tens))) clips.push(String(tens));
                if (ones > 0 && this.hasClip(voiceId, String(ones))) clips.push(String(ones));
            } else if (this.hasClip(voiceId, String(rem))) {
                clips.push(String(rem));
            }
        }
        return clips;
    }

    buildClipSequence(tokenStr, counterStr, voiceId) {
        const meta = VOICE_METADATA[voiceId] || { lang: 'en' };
        const seq = [];

        const chime = this.loadClip(voiceId, 'chime') || this.chimePcm;
        seq.push(chime);
        seq.push(silencePcm(80));

        const intro = this.loadClip(voiceId, 'token_number') || this.loadClip(voiceId, 'token');
        if (intro) seq.push(intro);

        const cleanTok = String(tokenStr || '').trim().toUpperCase();
        const m = cleanTok.match(/^([A-Z]+)?(\d+)$/);
        if (m) {
            const prefix = m[1] || '';
            const digits = m[2];
            for (const ch of prefix) {
                const lClip = this.loadClip(voiceId, ch);
                if (lClip) {
                    seq.push(lClip);
                    seq.push(silencePcm(40));
                }
            }
            const numVal = parseInt(digits, 10);
            const numClips = this.decomposeNumber(numVal, voiceId, meta.lang);
            if (numClips.length === 0) {
                // Fallback digit-by-digit
                for (const d of digits) {
                    const dClip = this.loadClip(voiceId, d);
                    if (dClip) seq.push(dClip);
                }
            } else {
                for (const name of numClips) {
                    const c = this.loadClip(voiceId, name);
                    if (c) seq.push(c);
                }
            }
        }

        const ctrNum = parseInt(String(counterStr || '').replace(/\D+/g, ''), 10);
        if (Number.isFinite(ctrNum) && ctrNum > 0) {
            seq.push(silencePcm(80));
            const ctrSpecific = this.loadClip(voiceId, `counter_${ctrNum}`);
            if (ctrSpecific) {
                seq.push(ctrSpecific);
            } else {
                const ctrClip = this.loadClip(voiceId, 'counter');
                if (ctrClip) seq.push(ctrClip);
                for (const name of this.decomposeNumber(ctrNum, voiceId, meta.lang)) {
                    const c = this.loadClip(voiceId, name);
                    if (c) seq.push(c);
                }
            }
        }

        const closing = this.loadClip(voiceId, 'closing');
        if (closing) seq.push(closing);

        // Return null if only chime was assembled (no voice clips present on disk)
        if (seq.length <= 2) return null;
        return Buffer.concat(seq);
    }

    async synthesizeWithPiper(text, voiceId) {
        const dir = path.join(VOICES_DIR, voiceId);
        if (!fs.existsSync(dir) || !fs.existsSync(PIPER_BIN)) return null;
        const onnx = fs.readdirSync(dir).find(f => f.endsWith('.onnx'));
        if (!onnx) return null;

        const modelPath = path.join(dir, onnx);
        const tmpWav = path.join(dir, `_tmp_${Date.now()}.wav`);
        try {
            await execFileAsync(PIPER_BIN, ['--model', modelPath, '--output_file', tmpWav], {
                input: text,
                windowsHide: true,
                timeout: 10000
            });
            const wavBuf = fs.readFileSync(tmpWav);
            const parsed = parseWavToFloat32Mono(wavBuf);
            const voicePcm = normalizeAndResampleTo16kPcm(parsed.samples, parsed.sampleRate);
            return Buffer.concat([this.chimePcm, silencePcm(80), voicePcm]);
        } finally {
            if (fs.existsSync(tmpWav)) fs.unlinkSync(tmpWav);
        }
    }

    async synthesizeWithSapi5(text, voiceId) {
        if (process.platform !== 'win32') return null;
        const meta = VOICE_METADATA[voiceId] || VOICE_METADATA['en-female'];
        const gender = meta.sapiGender || 'Female';
        const tmpWav = path.join(VOICES_DIR, `_sapi_${Date.now()}_${Math.random().toString(16).slice(2)}.wav`);
        const ps = `
            Add-Type -AssemblyName System.Speech
            $s = New-Object System.Speech.Synthesis.SpeechSynthesizer
            $v = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Gender -eq '${gender}' } | Select-Object -First 1
            if ($v) { $s.SelectVoice($v.VoiceInfo.Name) }
            $s.Rate = -1
            $fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
            $s.SetOutputToWaveFile($env:QMS_OUT_WAV, $fmt)
            $s.Speak($env:QMS_SPEAK_TEXT)
            $s.Dispose()
        `;
        try {
            await execFileAsync(
                'powershell.exe',
                ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps],
                {
                    env: { ...process.env, QMS_OUT_WAV: tmpWav, QMS_SPEAK_TEXT: text },
                    windowsHide: true,
                    timeout: 12000
                }
            );
            const wavBuf = fs.readFileSync(tmpWav);
            const parsed = parseWavToFloat32Mono(wavBuf);
            const voicePcm = normalizeAndResampleTo16kPcm(parsed.samples, parsed.sampleRate);
            return Buffer.concat([this.chimePcm, silencePcm(80), voicePcm]);
        } finally {
            if (fs.existsSync(tmpWav)) fs.unlinkSync(tmpWav);
        }
    }

    /**
     * Build 16 kHz 16-bit LE mono PCM for an automated token announcement.
     */
    async synthesizeTokenAnnouncement(tokenStr, counterStr, voiceId = 'en-female') {
        this.ensureDirs();
        // 1. Pre-recorded PCM / WAV slice concatenation (fastest, < 5 ms)
        const concatenated = this.buildClipSequence(tokenStr, counterStr, voiceId);
        if (concatenated) {
            return { pcm: concatenated, source: 'pcm-pack' };
        }

        // Build spoken phrase for TTS fallback
        const cleanTok = String(tokenStr || '').trim();
        const ctrNum = String(counterStr || '1').replace(/\D+/g, '') || '1';
        const spokenTok = cleanTok.replace(/([A-Za-z]+)(\d+)/, '$1 $2').split('').every(c => /\d/.test(c))
            ? String(parseInt(cleanTok, 10))
            : cleanTok;
        const phrase = `Token number ${spokenTok}, please proceed to counter ${ctrNum}.`;

        // 2. Piper offline neural TTS if installed
        const piperPcm = await this.synthesizeWithPiper(phrase, voiceId);
        if (piperPcm) {
            return { pcm: piperPcm, source: 'piper-tts' };
        }

        // 3. Windows SAPI5 offline TTS fallback (for English voices)
        const sapiPcm = await this.synthesizeWithSapi5(phrase, voiceId);
        if (sapiPcm) {
            return { pcm: sapiPcm, source: 'sapi5' };
        }

        // 4. Always fall back cleanly to chime
        return { pcm: this.chimePcm, source: 'chime-only' };
    }

    async synthesizeText(text, voiceId = 'en-female') {
        this.ensureDirs();
        const piperPcm = await this.synthesizeWithPiper(text, voiceId);
        if (piperPcm) return { pcm: piperPcm, source: 'piper-tts' };
        const sapiPcm = await this.synthesizeWithSapi5(text, voiceId);
        if (sapiPcm) return { pcm: sapiPcm, source: 'sapi5' };
        return { pcm: this.chimePcm, source: 'chime-only' };
    }
}
