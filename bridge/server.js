import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { WebSocketServer } from 'ws';
import { hasPinConfigured, loadPinDpapi, savePinDpapi } from './lib/dpapi.js';
import { EspClient } from './lib/espClient.js';
import { VoiceEngine } from './lib/voiceEngine.js';
import { QmsStore } from './lib/qmsStore.js';
import { parseWavToFloat32Mono, normalizeAndResampleTo16kPcm } from './lib/pcmUtils.js';

const PUBLIC_DIR = path.resolve(import.meta.dirname, 'public');

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml'
};

export function createBridgeServer(options = {}) {
    const port = options.port ?? Number(process.env.QMS_BRIDGE_PORT || 8787);
    const host = '127.0.0.1';
    const expectedHost = options.expectedHost || `displaysystem.localhost:${port}`;
    const expectedOrigin = options.expectedOrigin || `http://${expectedHost}`;

    let cachedPin = options.initialPin ?? null;
    if (!cachedPin) {
        if (!hasPinConfigured()) {
            savePinDpapi('1234');
            console.log('[BRIDGE] Initialized DPAPI PIN store with default PIN "1234". Change via UI or --set-pin.');
        }
        cachedPin = loadPinDpapi();
    }

    const voiceEngine = options.voiceEngine || new VoiceEngine();
    voiceEngine.ensureDirs();

    const qmsStore = options.qmsStore || new QmsStore({
        persist: options.persistQms !== false,
        filePath: options.qmsFilePath
    });

    const espClient = options.espClient || new EspClient({
        espBaseUrl: options.espBaseUrl,
        enableNetsh: options.enableNetsh,
        getPin: () => cachedPin
    });

    const state = {
        currentVoice: qmsStore.state.settings.defaultVoice || 'en-female',
        currentCounter: qmsStore.state.counters[0]?.number || '01',
        currentToken: '---',
        shiftLocked: false,
        audioQueue: Promise.resolve()
    };

    const uiClients = new Set();
    function broadcastUi(type, payload) {
        const msg = JSON.stringify({ type, payload, ts: Date.now() });
        for (const ws of uiClients) {
            if (ws.readyState === 1) {
                ws.send(msg);
            }
        }
    }

    espClient.on('status', (snap) => broadcastUi('status', { ...snap, ...getBridgeMeta() }));
    espClient.on('health', (health) => broadcastUi('health', health));
    espClient.on('disconnected', (snap) => broadcastUi('disconnected', snap));

    function getBridgeMeta() {
        return {
            currentVoice: state.currentVoice,
            currentCounter: state.currentCounter,
            currentToken: state.currentToken,
            shiftLocked: state.shiftLocked,
            dpapiConfigured: hasPinConfigured(),
            voices: voiceEngine.listVoices(),
            qms: qmsStore.getSnapshot()
        };
    }

    async function dispatchDisplayAndVoice({ token, counter, flash = true, announce = true, voice }) {
        const chosenVoice = voice || state.currentVoice;
        const chosenCounter = String(counter || state.currentCounter).trim() || '01';
        const requestId = makeRequestId();

        state.currentCounter = chosenCounter;
        state.currentVoice = chosenVoice;
        state.currentToken = token;

        let displayDelivered = false;
        let espResp = null;
        let displayError = null;
        try {
            espResp = await espClient.sendToken({ requestId, token, counter: chosenCounter, flash });
            displayDelivered = true;
        } catch (err) {
            displayError = err?.message || 'Display unavailable';
        }

        broadcastUi('token', { token, counter: chosenCounter, requestId, espResp, displayDelivered });

        if (announce && token !== '---' && displayDelivered) {
            enqueueAudioTask(async () => {
                const { pcm, source } = await voiceEngine.synthesizeTokenAnnouncement(token, chosenCounter, chosenVoice);
                await espClient.sendAudioClip(pcm, `${requestId}-aud`);
                broadcastUi('audio_sent', { token, source, bytes: pcm.length });
            }).catch((err) => {
                broadcastUi('error', { message: `Audio error: ${err.message}` });
            });
        }

        return { requestId, displayDelivered, displayError, espResp };
    }

    function isHostValid(req) {
        const hdrHost = (req.headers.host || '').toLowerCase();
        return hdrHost === expectedHost.toLowerCase();
    }

    function isOriginValid(req) {
        const origin = (req.headers.origin || '').toLowerCase();
        return origin === expectedOrigin.toLowerCase();
    }

    async function readBodyBuffer(req, maxBytes = 4 * 1024 * 1024) {
        const chunks = [];
        let total = 0;
        for await (const chunk of req) {
            total += chunk.length;
            if (total > maxBytes) {
                throw new Error('Payload too large');
            }
            chunks.push(chunk);
        }
        return Buffer.concat(chunks);
    }

    function sendJson(res, statusCode, obj) {
        const body = JSON.stringify(obj);
        res.writeHead(statusCode, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff'
        });
        res.end(body);
    }

    function enqueueAudioTask(fn) {
        const next = state.audioQueue.then(fn, fn);
        state.audioQueue = next.catch(() => {});
        return next;
    }

    function makeRequestId() {
        const d = new Date();
        const pad = (n, w = 2) => String(n).padStart(w, '0');
        const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
        return `${stamp}-${crypto.randomBytes(3).toString('hex')}`;
    }

    const server = http.createServer(async (req, res) => {
        try {
            // Layer 2 security: strict Host check on every request
            if (!isHostValid(req)) {
                return sendJson(res, 403, { ok: false, error: 'invalid_host' });
            }

            const urlObj = new URL(req.url, `http://${expectedHost}`);
            const pathname = urlObj.pathname;

            // Strict Origin check on all state-changing requests
            if (req.method !== 'GET' && req.method !== 'HEAD') {
                if (!isOriginValid(req)) {
                    return sendJson(res, 403, { ok: false, error: 'invalid_origin' });
                }
            }

            if (req.method === 'GET' && pathname === '/api/bridge/status') {
                return sendJson(res, 200, {
                    ok: true,
                    esp: espClient.getStateSnapshot(),
                    bridge: getBridgeMeta()
                });
            }

            if (req.method === 'GET' && pathname === '/api/bridge/voices') {
                return sendJson(res, 200, { ok: true, voices: voiceEngine.listVoices() });
            }

            // --- QMS Queue & Admin API ---
            if (req.method === 'GET' && pathname === '/api/qms/state') {
                return sendJson(res, 200, { ok: true, qms: qmsStore.getSnapshot() });
            }

            if (req.method === 'POST' && pathname === '/api/qms/tickets') {
                const raw = await readBodyBuffer(req, 8192);
                const body = JSON.parse(raw.toString('utf8') || '{}');
                const ticket = qmsStore.issueTicket({
                    serviceId: body.serviceId,
                    priority: body.priority,
                    note: body.note
                });
                const qms = qmsStore.getSnapshot();
                broadcastUi('qms', qms);
                return sendJson(res, 200, { ok: true, ticket, qms });
            }

            if (req.method === 'POST' && pathname === '/api/qms/tickets/call-next') {
                const raw = await readBodyBuffer(req, 8192);
                const body = JSON.parse(raw.toString('utf8') || '{}');
                const counter = String(body.counter || state.currentCounter || '01').trim() || '01';
                const ticket = qmsStore.callNext({ counter, serviceId: body.serviceId || 'all' });
                if (!ticket) {
                    return sendJson(res, 200, { ok: true, empty: true, qms: qmsStore.getSnapshot() });
                }
                const announce = body.announce !== undefined ? Boolean(body.announce) : qmsStore.state.settings.autoAnnounce;
                const dispatch = await dispatchDisplayAndVoice({
                    token: ticket.token,
                    counter,
                    flash: true,
                    announce,
                    voice: body.voice
                });
                const qms = qmsStore.getSnapshot();
                broadcastUi('qms', qms);
                return sendJson(res, 200, { ok: true, ticket, ...dispatch, qms });
            }

            if (req.method === 'POST' && pathname === '/api/qms/tickets/call') {
                const raw = await readBodyBuffer(req, 8192);
                const body = JSON.parse(raw.toString('utf8') || '{}');
                const counter = String(body.counter || state.currentCounter || '01').trim() || '01';
                const ticket = qmsStore.callTicket(body.ticketId, { counter });
                const announce = body.announce !== undefined ? Boolean(body.announce) : qmsStore.state.settings.autoAnnounce;
                const dispatch = await dispatchDisplayAndVoice({
                    token: ticket.token,
                    counter,
                    flash: true,
                    announce,
                    voice: body.voice
                });
                const qms = qmsStore.getSnapshot();
                broadcastUi('qms', qms);
                return sendJson(res, 200, { ok: true, ticket, ...dispatch, qms });
            }

            if (req.method === 'POST' && pathname === '/api/qms/tickets/status') {
                const raw = await readBodyBuffer(req, 8192);
                const body = JSON.parse(raw.toString('utf8') || '{}');
                const ticket = qmsStore.updateTicketStatus(body.ticketId, body.status);
                if (body.status !== 'waiting' && state.currentToken === ticket.token) {
                    state.currentToken = '---';
                    await dispatchDisplayAndVoice({ token: '---', counter: state.currentCounter, flash: false, announce: false });
                }
                const qms = qmsStore.getSnapshot();
                broadcastUi('qms', qms);
                return sendJson(res, 200, { ok: true, ticket, qms });
            }

            if (req.method === 'POST' && pathname === '/api/qms/tickets/clear') {
                const raw = await readBodyBuffer(req, 4096);
                const body = JSON.parse(raw.toString('utf8') || '{}');
                const counter = String(body.counter || state.currentCounter || '01').trim() || '01';
                qmsStore.completeCounterServing(counter);
                const dispatch = await dispatchDisplayAndVoice({ token: '---', counter, flash: false, announce: false });
                const qms = qmsStore.getSnapshot();
                broadcastUi('qms', qms);
                return sendJson(res, 200, { ok: true, ...dispatch, qms });
            }

            if (req.method === 'POST' && pathname === '/api/qms/admin/services') {
                const raw = await readBodyBuffer(req, 8192);
                const body = JSON.parse(raw.toString('utf8') || '{}');
                const service = qmsStore.saveService(body);
                const qms = qmsStore.getSnapshot();
                broadcastUi('qms', qms);
                return sendJson(res, 200, { ok: true, service, qms });
            }

            if (req.method === 'POST' && pathname === '/api/qms/admin/services/delete') {
                const raw = await readBodyBuffer(req, 4096);
                const body = JSON.parse(raw.toString('utf8') || '{}');
                qmsStore.deleteService(body.id);
                const qms = qmsStore.getSnapshot();
                broadcastUi('qms', qms);
                return sendJson(res, 200, { ok: true, qms });
            }

            if (req.method === 'POST' && pathname === '/api/qms/admin/counters') {
                const raw = await readBodyBuffer(req, 8192);
                const body = JSON.parse(raw.toString('utf8') || '{}');
                const counter = qmsStore.saveCounter(body);
                const qms = qmsStore.getSnapshot();
                broadcastUi('qms', qms);
                return sendJson(res, 200, { ok: true, counter, qms });
            }

            if (req.method === 'POST' && pathname === '/api/qms/admin/counters/delete') {
                const raw = await readBodyBuffer(req, 4096);
                const body = JSON.parse(raw.toString('utf8') || '{}');
                qmsStore.deleteCounter(body.id);
                const qms = qmsStore.getSnapshot();
                broadcastUi('qms', qms);
                return sendJson(res, 200, { ok: true, qms });
            }

            if (req.method === 'POST' && pathname === '/api/qms/admin/settings') {
                const raw = await readBodyBuffer(req, 8192);
                const body = JSON.parse(raw.toString('utf8') || '{}');
                const settings = qmsStore.updateSettings(body);
                if (settings.defaultVoice) state.currentVoice = settings.defaultVoice;

                let displaySynced = false;
                const espCfg = {};
                if (body.volumePct !== undefined) espCfg.volume_pct = settings.volumePct;
                if (body.brightnessPct !== undefined) espCfg.brightness_pct = settings.brightnessPct;
                if (body.counterLabel !== undefined) espCfg.counter_label = settings.counterLabel;
                if (Object.keys(espCfg).length > 0) {
                    espCfg.save = true;
                    try {
                        await espClient.sendConfig(espCfg);
                        displaySynced = true;
                    } catch {
                        displaySynced = false;
                    }
                }
                const qms = qmsStore.getSnapshot();
                broadcastUi('qms', qms);
                return sendJson(res, 200, { ok: true, settings, displaySynced, qms });
            }

            if (req.method === 'POST' && pathname === '/api/qms/admin/reset') {
                const raw = await readBodyBuffer(req, 4096);
                const body = JSON.parse(raw.toString('utf8') || '{}');
                qmsStore.resetDay({
                    clearHistory: Boolean(body.clearHistory),
                    resetSequences: body.resetSequences !== false
                });
                const qms = qmsStore.getSnapshot();
                broadcastUi('qms', qms);
                return sendJson(res, 200, { ok: true, qms });
            }

            if (req.method === 'POST' && pathname === '/api/bridge/token') {
                const raw = await readBodyBuffer(req, 16384);
                const body = JSON.parse(raw.toString('utf8'));
                const token = String(body.token ?? '').trim();
                if (!token) {
                    return sendJson(res, 400, { ok: false, error: 'token_required' });
                }

                const counter = String(body.counter ?? state.currentCounter).trim() || '01';
                const flash = body.flash !== false;
                const announce = body.announce !== false;
                const voice = body.voice || state.currentVoice;
                const requestId = body.request_id ? String(body.request_id) : makeRequestId();

                state.currentCounter = counter;
                state.currentVoice = voice;
                state.currentToken = token;

                const espResp = await espClient.sendToken({ requestId, token, counter, flash });
                broadcastUi('token', { token, counter, requestId, espResp });

                let audioInfo = null;
                if (announce && token !== '---') {
                    // Synthesize & stream asynchronously in serialized queue so display updates < 40ms
                    enqueueAudioTask(async () => {
                        const { pcm, source } = await voiceEngine.synthesizeTokenAnnouncement(token, counter, voice);
                        await espClient.sendAudioClip(pcm, `${requestId}-aud`);
                        broadcastUi('audio_sent', { token, source, bytes: pcm.length });
                    }).catch((err) => {
                        broadcastUi('error', { message: `Audio error: ${err.message}` });
                    });
                    audioInfo = { queued: true, voice };
                }

                return sendJson(res, 200, { ok: true, request_id: requestId, esp: espResp, audio: audioInfo });
            }

            if (req.method === 'POST' && pathname === '/api/bridge/announce-recording') {
                const raw = await readBodyBuffer(req, 4 * 1024 * 1024);
                const contentType = (req.headers['content-type'] || '').toLowerCase();
                let pcm16k;

                if (contentType.includes('application/octet-stream')) {
                    // Raw Float32Array + X-Sample-Rate header
                    const srcRate = Number(req.headers['x-sample-rate'] || 48000);
                    const f32 = new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.byteLength / 4));
                    pcm16k = normalizeAndResampleTo16kPcm(f32, srcRate, { normalize: true });
                } else {
                    // Standard WAV upload from browser MediaRecorder / WAV encoder
                    const parsed = parseWavToFloat32Mono(raw);
                    pcm16k = normalizeAndResampleTo16kPcm(parsed.samples, parsed.sampleRate, { normalize: true });
                }

                const requestId = makeRequestId();
                const espResp = await enqueueAudioTask(() => espClient.sendAudioClip(pcm16k, requestId));
                broadcastUi('audio_sent', { source: 'recording', bytes: pcm16k.length });
                return sendJson(res, 200, { ok: true, bytes_sent: pcm16k.length, esp: espResp });
            }

            if (req.method === 'POST' && pathname === '/api/bridge/announce-text') {
                const raw = await readBodyBuffer(req, 8192);
                const body = JSON.parse(raw.toString('utf8'));
                const text = String(body.text || '').trim();
                if (!text) return sendJson(res, 400, { ok: false, error: 'text_required' });
                const voice = body.voice || state.currentVoice;
                const { pcm, source } = await voiceEngine.synthesizeText(text, voice);
                const requestId = makeRequestId();
                const espResp = await enqueueAudioTask(() => espClient.sendAudioClip(pcm, requestId));
                return sendJson(res, 200, { ok: true, source, bytes_sent: pcm.length, esp: espResp });
            }

            if (req.method === 'POST' && pathname === '/api/bridge/config') {
                const raw = await readBodyBuffer(req, 8192);
                const body = JSON.parse(raw.toString('utf8'));
                if (body.voice) state.currentVoice = String(body.voice);
                if (body.counter) state.currentCounter = String(body.counter);

                const espCfg = {};
                if (body.volume_pct !== undefined) espCfg.volume_pct = Number(body.volume_pct);
                if (body.brightness_pct !== undefined) espCfg.brightness_pct = Number(body.brightness_pct);
                if (body.counter_label !== undefined) espCfg.counter_label = String(body.counter_label);
                if (body.chime) espCfg.chime = true;
                if (body.lock_mac) espCfg.lock_mac = true;
                if (body.save) espCfg.save = true;

                let espResp = null;
                if (Object.keys(espCfg).length > 0) {
                    espResp = await espClient.sendConfig(espCfg);
                }
                broadcastUi('status', { ...espClient.getStateSnapshot(), ...getBridgeMeta() });
                return sendJson(res, 200, { ok: true, esp: espResp });
            }

            if (req.method === 'POST' && pathname === '/api/bridge/pin') {
                const raw = await readBodyBuffer(req, 4096);
                const body = JSON.parse(raw.toString('utf8'));
                const newPin = String(body.pin || '');
                const storeInfo = savePinDpapi(newPin);
                cachedPin = newPin;
                espClient.sessionToken = null;
                await espClient.authenticate().catch(() => {});
                return sendJson(res, 200, { ok: true, store: storeInfo.method });
            }

            if (req.method === 'POST' && pathname === '/api/bridge/shift-lock') {
                const raw = await readBodyBuffer(req, 4096);
                const body = JSON.parse(raw.toString('utf8'));
                if (body.action === 'lock') {
                    state.shiftLocked = true;
                } else if (body.action === 'unlock') {
                    if (String(body.pin || '') !== cachedPin) {
                        return sendJson(res, 401, { ok: false, error: 'wrong_pin' });
                    }
                    state.shiftLocked = false;
                }
                broadcastUi('status', { ...espClient.getStateSnapshot(), ...getBridgeMeta() });
                return sendJson(res, 200, { ok: true, shiftLocked: state.shiftLocked });
            }

            // Static Browser UI files
            if (req.method === 'GET') {
                const relPath = pathname === '/' ? '/index.html' : pathname;
                const safeRel = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
                const filePath = path.join(PUBLIC_DIR, safeRel);
                if (filePath.startsWith(PUBLIC_DIR) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
                    const ext = path.extname(filePath).toLowerCase();
                    res.writeHead(200, {
                        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
                        'Cache-Control': 'no-store'
                    });
                    return fs.createReadStream(filePath).pipe(res);
                }
            }

            return sendJson(res, 404, { ok: false, error: 'not_found' });
        } catch (err) {
            return sendJson(res, 500, { ok: false, error: err?.message || 'internal_error' });
        }
    });

    const uiWss = new WebSocketServer({ noServer: true });
    const liveWss = new WebSocketServer({ noServer: true });

    uiWss.on('connection', (ws) => {
        uiClients.add(ws);
        ws.send(JSON.stringify({
            type: 'status',
            payload: { ...espClient.getStateSnapshot(), ...getBridgeMeta() },
            ts: Date.now()
        }));
        ws.on('close', () => uiClients.delete(ws));
    });

    liveWss.on('connection', (ws) => {
        ws.on('message', async (data, isBinary) => {
            if (!isBinary) {
                try {
                    const msg = JSON.parse(data.toString('utf8'));
                    if (msg.type === 'start') {
                        await espClient.openLiveAudioSocket();
                        ws.send(JSON.stringify({ type: 'live_ready' }));
                    } else if (msg.type === 'stop') {
                        espClient.closeLiveAudioSocket();
                        ws.send(JSON.stringify({ type: 'live_stopped' }));
                    }
                } catch (err) {
                    ws.send(JSON.stringify({ type: 'live_error', error: err.message }));
                }
                return;
            }
            // Binary 40 ms PCM frame (1,280 bytes) -> forward with >250ms drop-old-frames guard
            espClient.pushLiveAudioFrame(Buffer.isBuffer(data) ? data : Buffer.from(data));
        });

        ws.on('close', () => {
            espClient.closeLiveAudioSocket();
        });
    });

    server.on('upgrade', (req, socket, head) => {
        if (!isHostValid(req) || !isOriginValid(req)) {
            socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
            socket.destroy();
            return;
        }
        const pathname = new URL(req.url, `http://${expectedHost}`).pathname;
        if (pathname === '/ws/ui') {
            uiWss.handleUpgrade(req, socket, head, (ws) => uiWss.emit('connection', ws, req));
        } else if (pathname === '/ws/live-audio') {
            liveWss.handleUpgrade(req, socket, head, (ws) => liveWss.emit('connection', ws, req));
        } else {
            socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
            socket.destroy();
        }
    });

    return {
        server,
        espClient,
        voiceEngine,
        start: async () => {
            await new Promise((resolve) => server.listen(port, host, resolve));
            if (options.startWatchdog !== false) {
                espClient.startWatchdog();
            }
            const addr = server.address();
            return addr;
        },
        stop: async () => {
            espClient.stopWatchdog();
            espClient.closeLiveAudioSocket();
            for (const ws of uiClients) ws.terminate();
            uiWss.close();
            liveWss.close();
            server.closeAllConnections?.();
            await new Promise((resolve) => server.close(resolve));
        }
    };
}

// CLI entrypoint
if (import.meta.filename === process.argv[1] || process.argv[1]?.endsWith('server.js')) {
    const args = process.argv.slice(2);
    const setPinIdx = args.indexOf('--set-pin');
    if (setPinIdx !== -1) {
        const pin = args[setPinIdx + 1];
        if (!pin) {
            console.error('Usage: node server.js --set-pin <pin>');
            process.exit(1);
        }
        const info = savePinDpapi(pin);
        console.log(`[BRIDGE] Saved PIN securely (${info.method}) at ${info.path}`);
        process.exit(0);
    }

    const bridge = createBridgeServer();
    bridge.start().then((addr) => {
        console.log(`[BRIDGE] Listening strictly on http://${addr.address}:${addr.port}`);
        console.log(`[BRIDGE] Open http://displaysystem.localhost:${addr.port} in Chrome/Edge`);
    });
}
