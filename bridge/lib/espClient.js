import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { EventEmitter } from 'node:events';
import WebSocket from 'ws';

export class EspClient extends EventEmitter {
    constructor(options = {}) {
        super();
        this.espBaseUrl = (options.espBaseUrl || process.env.QMS_ESP_URL || 'http://192.168.147.1').replace(/\/+$/, '');
        this.espSsid = options.espSsid || process.env.QMS_ESP_SSID || 'TOK-DISPLAY-01';
        this.wifiInterface = options.wifiInterface || process.env.QMS_WIFI_INTERFACE || 'ESP-LINK';
        this.enableNetsh = options.enableNetsh ?? (process.platform === 'win32' && !process.env.QMS_DISABLE_NETSH);
        this.getPin = options.getPin;

        this.sessionToken = null;
        this.authInFlight = null;
        this.lockedUntilMs = 0;

        // Watchdog state
        this.watchdogTimer = null;
        this.consecutiveFailures = 0;
        this.reconnectAttempted = false;
        this.status = 'disconnected'; // 'online' | 'reconnecting' | 'disconnected'
        this.lastHealth = null;
        this.lastError = null;

        // Live audio WS proxy state
        this.espWs = null;
        this.espWsAuthed = false;
        this.liveQueue = [];
        this.liveDroppedFrames = 0;
        this.livePumpTimer = null;
        this.maxBufferedFrames = 6; // ~240 ms (6 * 40 ms = 240 ms <= 250 ms budget)
    }

    getStateSnapshot() {
        return {
            status: this.status,
            espBaseUrl: this.espBaseUrl,
            lastHealth: this.lastHealth,
            lastError: this.lastError,
            consecutiveFailures: this.consecutiveFailures,
            authenticated: Boolean(this.sessionToken),
            authLockedUntilMs: this.lockedUntilMs,
            liveWsConnected: Boolean(this.espWs && this.espWs.readyState === WebSocket.OPEN && this.espWsAuthed),
            liveDroppedFrames: this.liveDroppedFrames
        };
    }

    async fetchWithTimeout(url, init = {}, timeoutMs = 3000) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
            return await fetch(url, { ...init, signal: controller.signal });
        } finally {
            clearTimeout(timer);
        }
    }

    async checkHealth() {
        const res = await this.fetchWithTimeout(`${this.espBaseUrl}/api/health`, { method: 'GET' }, 1500);
        if (!res.ok) {
            throw new Error(`Health HTTP ${res.status}`);
        }
        const data = await res.json();
        this.lastHealth = data;
        this.lastError = null;
        return data;
    }

    triggerNetshReconnect() {
        if (!this.enableNetsh) return;
        // Ignore netsh stdout text per architecture rules — verify solely via HTTP health check
        execFile(
            'netsh',
            ['wlan', 'connect', `name=${this.espSsid}`, `ssid=${this.espSsid}`, `interface=${this.wifiInterface}`],
            { windowsHide: true, timeout: 5000 },
            () => {}
        );
    }

    startWatchdog() {
        if (this.watchdogTimer) return;
        const tick = async () => {
            let nextDelayMs = 3000;
            try {
                const health = await this.checkHealth();
                const prev = this.status;
                this.consecutiveFailures = 0;
                this.reconnectAttempted = false;
                this.status = 'online';
                if (prev !== 'online') {
                    this.emit('status', this.getStateSnapshot());
                } else {
                    this.emit('health', health);
                }
                // Pre-authenticate silently if PIN is configured and no session token yet
                if (!this.sessionToken && this.getPin && this.getPin() && Date.now() >= this.lockedUntilMs) {
                    this.authenticate().catch(() => {});
                }
            } catch (err) {
                this.consecutiveFailures++;
                this.lastError = err?.message || 'Health check failed';

                if (this.consecutiveFailures >= 2 && !this.reconnectAttempted) {
                    this.status = 'reconnecting';
                    this.reconnectAttempted = true;
                    this.emit('status', this.getStateSnapshot());
                    this.triggerNetshReconnect();
                    nextDelayMs = 3000; // Wait 3s after netsh, then confirm via /api/health
                } else if (this.reconnectAttempted) {
                    this.status = 'disconnected';
                    this.sessionToken = null;
                    this.emit('disconnected', this.getStateSnapshot());
                    this.emit('status', this.getStateSnapshot());
                    nextDelayMs = 8000; // Back off to every 8s when still offline
                    this.triggerNetshReconnect();
                } else {
                    this.status = 'reconnecting';
                    this.emit('status', this.getStateSnapshot());
                }
            }

            this.watchdogTimer = setTimeout(tick, nextDelayMs);
        };

        this.watchdogTimer = setTimeout(tick, 100);
    }

    stopWatchdog() {
        if (this.watchdogTimer) {
            clearTimeout(this.watchdogTimer);
            this.watchdogTimer = null;
        }
    }

    async authenticate() {
        if (this.authInFlight) return this.authInFlight;

        this.authInFlight = (async () => {
            if (Date.now() < this.lockedUntilMs) {
                const waitSec = Math.ceil((this.lockedUntilMs - Date.now()) / 1000);
                throw new Error(`ESP auth locked for ${waitSec}s`);
            }
            const pin = this.getPin ? this.getPin() : null;
            if (!pin) {
                throw new Error('Bridge PIN not configured');
            }

            const chRes = await this.fetchWithTimeout(`${this.espBaseUrl}/api/challenge`, { method: 'GET' }, 3000);
            if (chRes.status === 429) {
                const body = await chRes.json().catch(() => ({}));
                const retrySec = Number(body.retry_after_s || 60);
                this.lockedUntilMs = Date.now() + retrySec * 1000;
                throw new Error(`Challenge rate-limited (${retrySec}s)`);
            }
            if (!chRes.ok) {
                throw new Error(`Challenge failed: HTTP ${chRes.status}`);
            }

            const { nonce, salt } = await chRes.json();
            const saltBuf = Buffer.from(salt, 'hex');
            const nonceBuf = Buffer.from(nonce, 'hex');

            // secret = SHA256(pin + salt)
            const secret = crypto.createHash('sha256')
                .update(Buffer.from(pin, 'utf8'))
                .update(saltBuf)
                .digest();

            // hmac = HMAC-SHA256(secret, nonce)
            const hmacHex = crypto.createHmac('sha256', secret)
                .update(nonceBuf)
                .digest('hex');

            const authRes = await this.fetchWithTimeout(`${this.espBaseUrl}/api/auth`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ hmac: hmacHex })
            }, 3000);

            if (authRes.status === 429) {
                const body = await authRes.json().catch(() => ({}));
                const retrySec = Number(body.retry_after_s || 60);
                this.lockedUntilMs = Date.now() + retrySec * 1000;
                throw new Error(`Auth locked (${retrySec}s)`);
            }
            if (!authRes.ok) {
                const body = await authRes.json().catch(() => ({}));
                throw new Error(`Auth failed: ${body.error || authRes.status}`);
            }

            const authJson = await authRes.json();
            this.sessionToken = authJson.session_token;
            this.lockedUntilMs = 0;
            this.emit('status', this.getStateSnapshot());
            return this.sessionToken;
        })();

        try {
            return await this.authInFlight;
        } finally {
            this.authInFlight = null;
        }
    }

    /**
     * Execute an authenticated request with transparent 401 re-auth + single retry
     * preserving the exact same request_id.
     */
    async authedRequest(buildRequestFn, timeoutMs = 4000) {
        if (!this.sessionToken) {
            await this.authenticate();
        }
        let res = await this.fetchWithTimeout(...buildRequestFn(this.sessionToken), timeoutMs);
        if (res.status === 401) {
            this.sessionToken = null;
            await this.authenticate();
            res = await this.fetchWithTimeout(...buildRequestFn(this.sessionToken), timeoutMs);
        }
        return res;
    }

    async sendToken({ requestId, token, counter = '01', flash = true }) {
        const payload = JSON.stringify({
            request_id: requestId,
            token: String(token),
            counter: String(counter),
            flash: Boolean(flash)
        });

        const res = await this.authedRequest(
            (tok) => [
                `${this.espBaseUrl}/api/token`,
                {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'X-Session-Token': tok
                    },
                    body: payload
                }
            ],
            2500
        );

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            throw new Error(data.error || `POST /api/token HTTP ${res.status}`);
        }
        return data;
    }

    async sendAudioClip(pcmBuffer, requestId) {
        if (!Buffer.isBuffer(pcmBuffer) || pcmBuffer.length === 0) {
            return { ok: true, bytes_received: 0 };
        }
        const res = await this.authedRequest(
            (tok) => [
                `${this.espBaseUrl}/api/audio/clip`,
                {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/octet-stream',
                        'X-Session-Token': tok,
                        ...(requestId ? { 'X-Request-Id': requestId } : {})
                    },
                    body: pcmBuffer
                }
            ],
            15000
        );

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            throw new Error(data.error || `POST /api/audio/clip HTTP ${res.status}`);
        }
        return data;
    }

    async sendConfig(cfg) {
        const payload = JSON.stringify(cfg);
        const res = await this.authedRequest(
            (tok) => [
                `${this.espBaseUrl}/api/config`,
                {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'X-Session-Token': tok
                    },
                    body: payload
                }
            ],
            3000
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            throw new Error(data.error || `POST /api/config HTTP ${res.status}`);
        }
        return data;
    }

    async openLiveAudioSocket() {
        if (this.espWs && this.espWs.readyState === WebSocket.OPEN && this.espWsAuthed) {
            return;
        }
        if (!this.sessionToken) {
            await this.authenticate();
        }
        this.closeLiveAudioSocket();

        const wsUrl = this.espBaseUrl.replace(/^http/i, 'ws') + '/ws/audio';
        await new Promise((resolve, reject) => {
            const ws = new WebSocket(wsUrl);
            this.espWs = ws;
            this.espWsAuthed = false;
            this.liveQueue = [];

            const timer = setTimeout(() => {
                ws.terminate();
                reject(new Error('ESP WS auth timeout'));
            }, 4000);

            ws.on('open', () => {
                // Authenticate in first JSON frame so session_token never leaks in URL logs
                ws.send(JSON.stringify({ type: 'auth', session_token: this.sessionToken }));
            });

            ws.on('message', (raw) => {
                try {
                    const msg = JSON.parse(raw.toString());
                    if (msg.type === 'auth_ok') {
                        clearTimeout(timer);
                        this.espWsAuthed = true;
                        this.startLivePump();
                        this.emit('status', this.getStateSnapshot());
                        resolve();
                    } else if (msg.type === 'error') {
                        clearTimeout(timer);
                        reject(new Error(msg.error || 'ESP WS error'));
                    }
                } catch {
                    // Ignore non-JSON
                }
            });

            ws.on('close', () => {
                clearTimeout(timer);
                this.espWsAuthed = false;
                this.stopLivePump();
                this.espWs = null;
                this.emit('status', this.getStateSnapshot());
            });

            ws.on('error', (err) => {
                clearTimeout(timer);
                this.espWsAuthed = false;
                this.stopLivePump();
                reject(err);
            });
        });
    }

    pushLiveAudioFrame(frameBuf) {
        if (!this.espWs || this.espWs.readyState !== WebSocket.OPEN || !this.espWsAuthed) {
            return;
        }
        // Drop oldest frames if proxy queue exceeds ~240 ms (6 frames) to avoid latency pile-up
        while (this.liveQueue.length >= this.maxBufferedFrames) {
            this.liveQueue.shift();
            this.liveDroppedFrames++;
        }
        this.liveQueue.push(frameBuf);
        this.flushLiveQueue();
    }

    flushLiveQueue() {
        if (!this.espWs || this.espWs.readyState !== WebSocket.OPEN || !this.espWsAuthed) {
            return;
        }
        // If TCP send buffer is already backed up past ~250 ms (6 * 1280 = 7680 bytes), drop oldest queued frames
        if (this.espWs.bufferedAmount > this.maxBufferedFrames * 1280) {
            while (this.liveQueue.length > 1) {
                this.liveQueue.shift();
                this.liveDroppedFrames++;
            }
            return;
        }
        while (this.liveQueue.length > 0 && this.espWs.bufferedAmount <= 4 * 1280) {
            const frame = this.liveQueue.shift();
            this.espWs.send(frame, { binary: true });
        }
    }

    startLivePump() {
        this.stopLivePump();
        this.livePumpTimer = setInterval(() => this.flushLiveQueue(), 20);
    }

    stopLivePump() {
        if (this.livePumpTimer) {
            clearInterval(this.livePumpTimer);
            this.livePumpTimer = null;
        }
    }

    closeLiveAudioSocket() {
        this.stopLivePump();
        this.liveQueue = [];
        if (this.espWs) {
            try {
                if (this.espWs.readyState === WebSocket.OPEN && this.espWsAuthed) {
                    this.espWs.send(JSON.stringify({ type: 'stop' }));
                }
                this.espWs.close();
            } catch {
                // ignore
            }
            this.espWs = null;
            this.espWsAuthed = false;
        }
    }
}
