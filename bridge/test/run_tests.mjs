import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import WebSocket, { WebSocketServer } from 'ws';
import { createBridgeServer } from '../server.js';
import { savePinDpapi, loadPinDpapi } from '../lib/dpapi.js';
import { normalizeAndResampleTo16kPcm, parseWavToFloat32Mono } from '../lib/pcmUtils.js';
import { VoiceEngine } from '../lib/voiceEngine.js';

function createMockEsp({ pin = '1234' } = {}) {
    const salt = crypto.randomBytes(16);
    const secret = crypto.createHash('sha256').update(Buffer.from(pin, 'utf8')).update(salt).digest();

    let activeNonce = null;
    let sessionToken = null;
    let failCount = 0;
    let lockedUntil = 0;
    let currentToken = '---';
    const seenReqIds = new Set();
    const tokenHistory = [];
    const receivedClips = [];
    const wsBinaryFrames = [];

    const server = http.createServer(async (req, res) => {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const raw = Buffer.concat(chunks);
        const urlPath = new URL(req.url, 'http://127.0.0.1').pathname;

        const send = (code, obj, extraHeaders = {}) => {
            res.writeHead(code, { 'Content-Type': 'application/json', ...extraHeaders });
            res.end(JSON.stringify(obj));
        };

        if (req.method === 'GET' && urlPath === '/api/health') {
            return send(200, { ok: true, token: currentToken, uptime_s: 12, audio_busy: false });
        }

        if (req.method === 'GET' && urlPath === '/api/challenge') {
            if (Date.now() < lockedUntil) {
                return send(429, { ok: false, error: 'rate_limited', retry_after_s: 60 }, { 'Retry-After': '60' });
            }
            activeNonce = crypto.randomBytes(16);
            return send(200, { ok: true, nonce: activeNonce.toString('hex'), salt: salt.toString('hex'), expires_in: 15 });
        }

        if (req.method === 'POST' && urlPath === '/api/auth') {
            if (Date.now() < lockedUntil) {
                return send(429, { ok: false, error: 'locked', retry_after_s: 60 }, { 'Retry-After': '60' });
            }
            const body = JSON.parse(raw.toString('utf8'));
            const expected = activeNonce ? crypto.createHmac('sha256', secret).update(activeNonce).digest('hex') : '';
            activeNonce = null;
            if (expected && body.hmac === expected) {
                failCount = 0;
                sessionToken = crypto.randomBytes(32).toString('hex');
                return send(200, { ok: true, session_token: sessionToken });
            }
            failCount++;
            if (failCount >= 5) {
                lockedUntil = Date.now() + 60000;
                failCount = 0;
            }
            return send(401, { ok: false, error: 'invalid_hmac' });
        }

        const hdrTok = req.headers['x-session-token'];
        if (!sessionToken || hdrTok !== sessionToken) {
            return send(401, { ok: false, error: 'unauthorized' });
        }

        if (req.method === 'POST' && urlPath === '/api/token') {
            const body = JSON.parse(raw.toString('utf8'));
            const dup = seenReqIds.has(body.request_id);
            if (!dup) {
                seenReqIds.add(body.request_id);
                currentToken = body.token;
                tokenHistory.push(body);
            }
            return send(200, { ok: true, duplicate: dup, token: currentToken });
        }

        if (req.method === 'POST' && urlPath === '/api/audio/clip') {
            receivedClips.push(raw);
            return send(200, { ok: true, bytes_received: raw.length });
        }

        if (req.method === 'POST' && urlPath === '/api/config') {
            return send(200, { ok: true });
        }

        return send(404, { ok: false });
    });

    const wss = new WebSocketServer({ server, path: '/ws/audio' });
    wss.on('connection', (ws) => {
        let authed = false;
        ws.on('message', (data, isBinary) => {
            if (!isBinary) {
                const msg = JSON.parse(data.toString('utf8'));
                if (msg.type === 'auth') {
                    if (sessionToken && msg.session_token === sessionToken) {
                        authed = true;
                        ws.send(JSON.stringify({ type: 'auth_ok' }));
                    } else {
                        ws.send(JSON.stringify({ type: 'error', error: 'unauthorized' }));
                        ws.close();
                    }
                }
            } else if (authed) {
                wsBinaryFrames.push(Buffer.from(data));
            }
        });
    });

    return {
        start: () => new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
            const addr = server.address();
            resolve(`http://127.0.0.1:${addr.port}`);
        })),
        stop: () => new Promise((resolve) => {
            for (const client of wss.clients) client.terminate();
            wss.close();
            server.closeAllConnections?.();
            server.close(resolve);
        }),
        wipeSession: () => { sessionToken = null; },
        getState: () => ({ currentToken, tokenHistory, receivedClips, wsBinaryFrames })
    };
}

test('DPAPI protects and unprotects PIN round-trip', () => {
    const info = savePinDpapi('987654');
    assert.ok(info.method);
    const loaded = loadPinDpapi();
    assert.equal(loaded, '987654');
    // Restore default
    savePinDpapi('1234');
});

test('PCM resampler and normalizer outputs 16 kHz 16-bit mono PCM', () => {
    // 0.1s sine wave at 48 kHz
    const srcRate = 48000;
    const len = 4800;
    const f32 = new Float32Array(len);
    for (let i = 0; i < len; i++) {
        f32[i] = 0.2 * Math.sin(2 * Math.PI * 440 * (i / srcRate));
    }
    const pcm16k = normalizeAndResampleTo16kPcm(f32, srcRate, { normalize: true });
    assert.equal(pcm16k.length, 1600 * 2); // 0.1s @ 16kHz * 2 bytes

    // Build WAV header and verify parseWavToFloat32Mono
    const wav = Buffer.alloc(44 + pcm16k.length);
    wav.write('RIFF', 0);
    wav.writeUInt32LE(36 + pcm16k.length, 4);
    wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(16000, 24);
    wav.writeUInt32LE(32000, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write('data', 36);
    wav.writeUInt32LE(pcm16k.length, 40);
    pcm16k.copy(wav, 44);

    const parsed = parseWavToFloat32Mono(wav);
    assert.equal(parsed.sampleRate, 16000);
    assert.equal(parsed.samples.length, 1600);
});

test('Offline VoiceEngine synthesizes token A12 and 343 in 16 kHz PCM', async () => {
    const ve = new VoiceEngine();
    const res1 = await ve.synthesizeTokenAnnouncement('343', '01', 'en-female');
    assert.ok(res1.pcm.length > 3200);
    assert.equal(res1.pcm.length % 2, 0);

    const res2 = await ve.synthesizeTokenAnnouncement('A12', '02', 'en-male');
    assert.ok(res2.pcm.length > 3200);
    assert.equal(res2.pcm.length % 2, 0);
});

function rawHttpRequest(urlStr, { method = 'GET', headers = {}, body = null } = {}) {
    return new Promise((resolve, reject) => {
        const u = new URL(urlStr);
        const req = http.request(
            {
                hostname: u.hostname,
                port: u.port,
                path: u.pathname + u.search,
                method,
                headers
            },
            (res) => {
                const chunks = [];
                res.on('data', (c) => chunks.push(c));
                res.on('end', () => {
                    const text = Buffer.concat(chunks).toString('utf8');
                    resolve({
                        status: res.statusCode,
                        headers: res.headers,
                        text,
                        json: () => JSON.parse(text)
                    });
                });
            }
        );
        req.on('error', reject);
        if (body) req.write(body);
        req.end();
    });
}

test('Bridge security boundaries, 401 retry, rapid burst, lockout, and live WS proxy', async () => {
    const mockEsp = createMockEsp({ pin: '4321' });
    const espUrl = await mockEsp.start();

    const bridgePort = 18787;
    const expectedHost = `displaysystem.localhost:${bridgePort}`;
    const expectedOrigin = `http://${expectedHost}`;
    const bridge = createBridgeServer({
        port: bridgePort,
        expectedHost,
        expectedOrigin,
        espBaseUrl: espUrl,
        initialPin: '4321',
        enableNetsh: false,
        startWatchdog: false,
        persistQms: false
    });
    const addr = await bridge.start();
    const baseUrl = `http://${addr.address}:${addr.port}`;

    try {
        // 1. Wrong Host header must be rejected with 403
        const badHost = await rawHttpRequest(`${baseUrl}/api/bridge/status`, {
            headers: { Host: 'evil.com:18787' }
        });
        assert.equal(badHost.status, 403);

        // 2. Wrong Origin header on POST must be rejected with 403
        const badOrigin = await rawHttpRequest(`${baseUrl}/api/bridge/token`, {
            method: 'POST',
            headers: {
                Host: expectedHost,
                Origin: 'http://evil.com',
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ token: '999', announce: false })
        });
        assert.equal(badOrigin.status, 403);

        // 3. Valid token dispatch succeeds
        const okTok = await rawHttpRequest(`${baseUrl}/api/bridge/token`, {
            method: 'POST',
            headers: {
                Host: expectedHost,
                Origin: expectedOrigin,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ request_id: 'req-1', token: '343', counter: '01', announce: false })
        });
        assert.equal(okTok.status, 200);
        assert.equal(mockEsp.getState().currentToken, '343');

        // 4. Simulate ESP power-cut wiping RAM session token -> bridge must auto re-auth & retry with SAME request_id
        mockEsp.wipeSession();
        const retryTok = await rawHttpRequest(`${baseUrl}/api/bridge/token`, {
            method: 'POST',
            headers: {
                Host: expectedHost,
                Origin: expectedOrigin,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ request_id: 'req-2-powercut', token: 'B045', counter: '02', announce: false })
        });
        assert.equal(retryTok.status, 200);
        const retryJson = retryTok.json();
        assert.equal(retryJson.request_id, 'req-2-powercut');
        assert.equal(mockEsp.getState().currentToken, 'B045');

        // 5. Rapid burst of 20 token updates settles cleanly on #20
        for (let i = 1; i <= 20; i++) {
            const r = await rawHttpRequest(`${baseUrl}/api/bridge/token`, {
                method: 'POST',
                headers: {
                    Host: expectedHost,
                    Origin: expectedOrigin,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ request_id: `burst-${i}`, token: String(i).padStart(3, '0'), announce: false })
            });
            assert.equal(r.status, 200);
        }
        assert.equal(mockEsp.getState().currentToken, '020');

        // 6. Live audio WebSocket proxy sends binary 40ms frames via first-frame auth
        await new Promise((resolve, reject) => {
            const ws = new WebSocket(`ws://${addr.address}:${addr.port}/ws/live-audio`, {
                headers: { Host: expectedHost, Origin: expectedOrigin }
            });
            ws.on('open', () => ws.send(JSON.stringify({ type: 'start' })));
            ws.on('message', (msg) => {
                const parsed = JSON.parse(msg.toString());
                if (parsed.type === 'live_ready') {
                    const frame = Buffer.alloc(1280, 0x11);
                    ws.send(frame, { binary: true });
                    ws.send(frame, { binary: true });
                    setTimeout(() => {
                        ws.send(JSON.stringify({ type: 'stop' }));
                        ws.close();
                        resolve();
                    }, 120);
                }
            });
            ws.on('error', reject);
        });
        assert.ok(mockEsp.getState().wsBinaryFrames.length >= 2);
        assert.equal(mockEsp.getState().wsBinaryFrames[0].length, 1280);

        // 7. >250ms queue drop-old-frames guard on EspClient
        bridge.espClient.liveDroppedFrames = 0;
        bridge.espClient.espWs = { readyState: WebSocket.OPEN, bufferedAmount: 0, send: () => {} };
        bridge.espClient.espWsAuthed = true;
        // Simulate backed-up socket bufferedAmount > 6 * 1280
        bridge.espClient.espWs.bufferedAmount = 10000;
        for (let i = 0; i < 10; i++) {
            bridge.espClient.pushLiveAudioFrame(Buffer.alloc(1280));
        }
        assert.ok(bridge.espClient.liveDroppedFrames > 0);

        // 8. 5 wrong PIN logins trigger 6th attempt -> HTTP 429 Lockout
        for (let attempt = 1; attempt <= 5; attempt++) {
            await fetch(`${espUrl}/api/challenge`);
            const bad = await fetch(`${espUrl}/api/auth`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ hmac: '0'.repeat(64) })
            });
            assert.equal(bad.status, 401);
        }
        const sixth = await fetch(`${espUrl}/api/auth`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ hmac: '0'.repeat(64) })
        });
        assert.equal(sixth.status, 429);
    } finally {
        await bridge.stop();
        await mockEsp.stop();
    }
});

test('QMS queue lifecycle, priority calling, admin config, and clean UI HTML', async () => {
    const mockEsp = createMockEsp({ pin: '1234' });
    const espUrl = await mockEsp.start();

    const bridgePort = 18788;
    const expectedHost = `displaysystem.localhost:${bridgePort}`;
    const expectedOrigin = `http://${expectedHost}`;
    const bridge = createBridgeServer({
        port: bridgePort,
        expectedHost,
        expectedOrigin,
        espBaseUrl: espUrl,
        initialPin: '1234',
        enableNetsh: false,
        startWatchdog: false,
        persistQms: false
    });
    const addr = await bridge.start();
    const baseUrl = `http://${addr.address}:${addr.port}`;
    const postHeaders = {
        Host: expectedHost,
        Origin: expectedOrigin,
        'Content-Type': 'application/json'
    };

    try {
        // 1. Verify UI HTML does not contain removed telemetry strings
        const htmlRes = await rawHttpRequest(`${baseUrl}/`, { headers: { Host: expectedHost } });
        assert.equal(htmlRes.status, 200);
        for (const forbidden of [
            'CYD Node & Security Telemetry',
            'DPAPI PROTECTED',
            'Secure Context / Mic',
            'ESP Uptime / Heap',
            'L2 MAC Allowlist',
            'Live Dropped Frames',
            'watchdog retrying',
            'http://displaysystem.localhost:8787'
        ]) {
            assert.equal(htmlRes.text.includes(forbidden), false, `UI must not include "${forbidden}"`);
        }

        // 2. Issue standard ticket then priority ticket -> priority must be called first
        const t1 = await rawHttpRequest(`${baseUrl}/api/qms/tickets`, {
            method: 'POST',
            headers: postHeaders,
            body: JSON.stringify({ serviceId: 'general', note: 'Walk-in' })
        });
        assert.equal(t1.status, 200);
        assert.equal(t1.json().ticket.token, 'A001');

        const t2 = await rawHttpRequest(`${baseUrl}/api/qms/tickets`, {
            method: 'POST',
            headers: postHeaders,
            body: JSON.stringify({ serviceId: 'priority' })
        });
        assert.equal(t2.status, 200);
        assert.equal(t2.json().ticket.token, 'P001');

        const next1 = await rawHttpRequest(`${baseUrl}/api/qms/tickets/call-next`, {
            method: 'POST',
            headers: postHeaders,
            body: JSON.stringify({ counter: '02', announce: false })
        });
        assert.equal(next1.status, 200);
        assert.equal(next1.json().ticket.token, 'P001');
        assert.equal(mockEsp.getState().currentToken, 'P001');

        // 3. Call next again completes P001 and serves A001
        const next2 = await rawHttpRequest(`${baseUrl}/api/qms/tickets/call-next`, {
            method: 'POST',
            headers: postHeaders,
            body: JSON.stringify({ counter: '02', announce: false })
        });
        assert.equal(next2.status, 200);
        assert.equal(next2.json().ticket.token, 'A001');
        assert.equal(next2.json().qms.stats.servedToday, 1);

        // 4. Admin: add service, add counter, update settings
        const addSvc = await rawHttpRequest(`${baseUrl}/api/qms/admin/services`, {
            method: 'POST',
            headers: postHeaders,
            body: JSON.stringify({ name: 'Support', prefix: 'S', nextNumber: 10 })
        });
        assert.equal(addSvc.status, 200);
        assert.equal(addSvc.json().service.prefix, 'S');

        const addCtr = await rawHttpRequest(`${baseUrl}/api/qms/admin/counters`, {
            method: 'POST',
            headers: postHeaders,
            body: JSON.stringify({ number: '04', name: 'Express Desk' })
        });
        assert.equal(addCtr.status, 200);
        assert.equal(addCtr.json().counter.number, '04');

        const updCfg = await rawHttpRequest(`${baseUrl}/api/qms/admin/settings`, {
            method: 'POST',
            headers: postHeaders,
            body: JSON.stringify({ organizationName: 'City Clinic', volumePct: 65, brightnessPct: 80 })
        });
        assert.equal(updCfg.status, 200);
        assert.equal(updCfg.json().qms.organizationName, 'City Clinic');
        assert.equal(updCfg.json().displaySynced, true);
    } finally {
        await bridge.stop();
        await mockEsp.stop();
    }
});
