(() => {
    const connBadge = document.getElementById('connBadge');
    const connText = document.getElementById('connText');
    const displayedToken = document.getElementById('displayedToken');
    const voiceSelect = document.getElementById('voiceSelect');
    const lockBtn = document.getElementById('lockBtn');
    const announceToggle = document.getElementById('announceToggle');

    const tokenInput = document.getElementById('tokenInput');
    const counterInput = document.getElementById('counterInput');
    const sendBtn = document.getElementById('sendBtn');
    const nextBtn = document.getElementById('nextBtn');
    const recallBtn = document.getElementById('recallBtn');
    const chimeBtn = document.getElementById('chimeBtn');
    const clearBtn = document.getElementById('clearBtn');

    const recBtn = document.getElementById('recBtn');
    const recStopBtn = document.getElementById('recStopBtn');
    const recPreviewBtn = document.getElementById('recPreviewBtn');
    const recSendBtn = document.getElementById('recSendBtn');
    const recDiscardBtn = document.getElementById('recDiscardBtn');
    const recTimer = document.getElementById('recTimer');
    const recPlayer = document.getElementById('recPlayer');

    const pttBtn = document.getElementById('pttBtn');
    const liveToggleBtn = document.getElementById('liveToggleBtn');
    const vuFill = document.getElementById('vuFill');
    const liveStats = document.getElementById('liveStats');

    const diagSecure = document.getElementById('diagSecure');
    const diagHeap = document.getElementById('diagHeap');
    const diagMac = document.getElementById('diagMac');
    const diagDrops = document.getElementById('diagDrops');
    const volInput = document.getElementById('volInput');
    const briInput = document.getElementById('briInput');
    const applyCfgBtn = document.getElementById('applyCfgBtn');
    const lockMacBtn = document.getElementById('lockMacBtn');
    const newPinInput = document.getElementById('newPinInput');
    const savePinBtn = document.getElementById('savePinBtn');
    const statusLog = document.getElementById('statusLog');

    const lockOverlay = document.getElementById('lockOverlay');
    const unlockPinInput = document.getElementById('unlockPinInput');
    const unlockBtn = document.getElementById('unlockBtn');
    const unlockErr = document.getElementById('unlockErr');

    let lastSentToken = '---';
    let uiWs = null;

    // Recording state (captures clean Float32 -> WAV for local preview & upload)
    let recCtx = null;
    let recStream = null;
    let recWorklet = null;
    let recChunks = [];
    let recWavBlob = null;
    let recTimerInt = null;
    let recStartedMs = 0;

    // Live mic streaming state (AudioWorklet 40ms / 1280B binary frames)
    let liveCtx = null;
    let liveStream = null;
    let liveWorklet = null;
    let liveWs = null;
    let liveActive = false;
    let liveToggleOn = false;
    let spaceHeld = false;
    let liveFramesSent = 0;

    function log(msg) {
        statusLog.textContent = msg;
    }

    async function apiPost(url, bodyObj) {
        const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(bodyObj)
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            throw new Error(data.error || `HTTP ${res.status}`);
        }
        return data;
    }

    function applyStatusSnapshot(data) {
        const esp = data.esp || data;
        const bridge = data.bridge || data;

        const st = esp.status || 'disconnected';
        connBadge.className = `status-pill status-${st}`;
        connText.textContent = st === 'online' ? 'Online' : (st === 'reconnecting' ? 'Reconnecting...' : 'Disconnected');

        const h = esp.lastHealth;
        if (h) {
            displayedToken.textContent = h.token || '---';
            diagHeap.textContent = `${h.uptime_s}s / ${Math.round((h.free_heap || 0) / 1024)} KB`;
            diagMac.textContent = `${h.mac_locked ? 'LOCKED' : 'OPEN'} (${h.client_mac || 'none'})`;
            if (document.activeElement !== volInput && h.volume_pct !== undefined) volInput.value = h.volume_pct;
            if (document.activeElement !== briInput && h.brightness_pct !== undefined) briInput.value = h.brightness_pct;
        }
        diagDrops.textContent = String(esp.liveDroppedFrames || 0);
        diagSecure.textContent = `${window.isSecureContext ? 'Secure' : 'Insecure'} | ${navigator.mediaDevices ? 'Mic API OK' : 'No Mic'}`;

        if (Array.isArray(bridge.voices) && voiceSelect.options.length === 0) {
            for (const v of bridge.voices) {
                const opt = document.createElement('option');
                opt.value = v.id;
                opt.textContent = v.label;
                voiceSelect.appendChild(opt);
            }
        }
        if (bridge.currentVoice && voiceSelect.value !== bridge.currentVoice) {
            voiceSelect.value = bridge.currentVoice;
        }
        if (bridge.shiftLocked) {
            lockOverlay.classList.remove('hidden');
        } else {
            lockOverlay.classList.add('hidden');
        }
    }

    function connectUiSocket() {
        const wsUrl = `ws://${window.location.host}/ws/ui`;
        uiWs = new WebSocket(wsUrl);
        uiWs.onmessage = (ev) => {
            try {
                const msg = JSON.parse(ev.data);
                if (msg.type === 'status' || msg.type === 'disconnected') {
                    applyStatusSnapshot(msg.payload);
                    if (msg.type === 'disconnected') {
                        log('ESP-LINK offline — watchdog retrying...');
                    }
                } else if (msg.type === 'health') {
                    applyStatusSnapshot({ esp: { status: 'online', lastHealth: msg.payload }, bridge: {} });
                } else if (msg.type === 'token') {
                    displayedToken.textContent = msg.payload.token;
                    lastSentToken = msg.payload.token;
                } else if (msg.type === 'audio_sent') {
                    log(`Audio streamed (${msg.payload.source}, ${Math.round(msg.payload.bytes / 1024)} KB)`);
                } else if (msg.type === 'error') {
                    log(msg.payload.message);
                }
            } catch {
                // ignore
            }
        };
        uiWs.onclose = () => {
            setTimeout(connectUiSocket, 2000);
        };
    }

    function incrementTokenString(tok) {
        const trimmed = String(tok || '').trim().toUpperCase();
        const m = trimmed.match(/^([A-Z]*)(\d+)$/);
        if (!m) return '001';
        const prefix = m[1];
        const digits = m[2];
        const nextNum = parseInt(digits, 10) + 1;
        return prefix + String(nextNum).padStart(digits.length, '0');
    }

    async function dispatchToken(tokStr, { recall = false } = {}) {
        const token = String(tokStr || '').trim();
        if (!token) return;
        try {
            const res = await apiPost('/api/bridge/token', {
                token,
                counter: counterInput.value.trim() || '01',
                flash: true,
                announce: announceToggle.checked,
                voice: voiceSelect.value
            });
            lastSentToken = token;
            displayedToken.textContent = token;
            log(`${recall ? 'Recalled' : 'Sent'} token ${token} (id: ${res.request_id})`);
        } catch (err) {
            log(`Error: ${err.message}`);
        }
    }

    sendBtn.addEventListener('click', () => dispatchToken(tokenInput.value));
    tokenInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') dispatchToken(tokenInput.value);
    });
    nextBtn.addEventListener('click', () => {
        const nextTok = incrementTokenString(tokenInput.value);
        tokenInput.value = nextTok;
        dispatchToken(nextTok);
    });
    recallBtn.addEventListener('click', () => {
        const tok = lastSentToken !== '---' ? lastSentToken : tokenInput.value;
        dispatchToken(tok, { recall: true });
    });
    clearBtn.addEventListener('click', async () => {
        try {
            await apiPost('/api/bridge/token', {
                token: '---',
                counter: counterInput.value.trim() || '01',
                flash: false,
                announce: false
            });
            displayedToken.textContent = '---';
            log('Cleared display to ---');
        } catch (err) {
            log(`Error: ${err.message}`);
        }
    });
    chimeBtn.addEventListener('click', async () => {
        try {
            await apiPost('/api/bridge/config', { chime: true });
            log('Triggered Ting-Tong chime');
        } catch (err) {
            log(`Error: ${err.message}`);
        }
    });

    voiceSelect.addEventListener('change', () => {
        apiPost('/api/bridge/config', { voice: voiceSelect.value }).catch(() => {});
    });

    // --- Record-and-Verify Panel (WAV encode -> Local Preview -> Send to ESP) ---
    function encodePcm16ToWav(int16Chunks, sampleRate = 16000) {
        let totalSamples = 0;
        for (const c of int16Chunks) totalSamples += c.length;
        const dataBytes = totalSamples * 2;
        const buf = new ArrayBuffer(44 + dataBytes);
        const view = new DataView(buf);
        const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };

        writeStr(0, 'RIFF');
        view.setUint32(4, 36 + dataBytes, true);
        writeStr(8, 'WAVE');
        writeStr(12, 'fmt ');
        view.setUint32(16, 16, true);
        view.setUint16(20, 1, true);
        view.setUint16(22, 1, true);
        view.setUint32(24, sampleRate, true);
        view.setUint32(28, sampleRate * 2, true);
        view.setUint16(32, 2, true);
        view.setUint16(34, 16, true);
        writeStr(36, 'data');
        view.setUint32(40, dataBytes, true);

        let pos = 44;
        for (const chunk of int16Chunks) {
            for (let i = 0; i < chunk.length; i++) {
                view.setInt16(pos, chunk[i], true);
                pos += 2;
            }
        }
        return new Blob([buf], { type: 'audio/wav' });
    }

    recBtn.addEventListener('click', async () => {
        try {
            recChunks = [];
            recWavBlob = null;
            recPlayer.classList.add('hidden');
            recStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
            recCtx = new AudioContext();
            await recCtx.audioWorklet.addModule('/audio-worklet-processor.js');
            const src = recCtx.createMediaStreamSource(recStream);
            recWorklet = new AudioWorkletNode(recCtx, 'pcm16k-worklet');
            recWorklet.port.onmessage = (ev) => {
                if (ev.data.type === 'frame') {
                    recChunks.push(new Int16Array(ev.data.buffer));
                }
            };
            src.connect(recWorklet);

            recBtn.disabled = true;
            recStopBtn.disabled = false;
            recPreviewBtn.disabled = true;
            recSendBtn.disabled = true;
            recDiscardBtn.disabled = true;
            recStartedMs = Date.now();
            recTimerInt = setInterval(() => {
                recTimer.textContent = `${((Date.now() - recStartedMs) / 1000).toFixed(1)}s`;
            }, 100);
            log('Recording announcement...');
        } catch (err) {
            log(`Mic error: ${err.message}`);
        }
    });

    function stopRecordingCapture() {
        clearInterval(recTimerInt);
        if (recWorklet) { recWorklet.disconnect(); recWorklet = null; }
        if (recStream) { recStream.getTracks().forEach(t => t.stop()); recStream = null; }
        if (recCtx) { recCtx.close(); recCtx = null; }
    }

    recStopBtn.addEventListener('click', () => {
        stopRecordingCapture();
        recWavBlob = encodePcm16ToWav(recChunks, 16000);
        recPlayer.src = URL.createObjectURL(recWavBlob);
        recPlayer.classList.remove('hidden');
        recBtn.disabled = false;
        recStopBtn.disabled = true;
        recPreviewBtn.disabled = false;
        recSendBtn.disabled = false;
        recDiscardBtn.disabled = false;
        log('Recording ready — preview or send');
    });

    recPreviewBtn.addEventListener('click', () => {
        if (recPlayer.src) {
            recPlayer.currentTime = 0;
            recPlayer.play();
        }
    });

    recSendBtn.addEventListener('click', async () => {
        if (!recWavBlob) return;
        try {
            recSendBtn.disabled = true;
            const res = await fetch('/api/bridge/announce-recording', {
                method: 'POST',
                headers: { 'Content-Type': 'audio/wav' },
                body: recWavBlob
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
            log(`Sent verified recording (${Math.round(data.bytes_sent / 1024)} KB)`);
            recDiscardBtn.click();
        } catch (err) {
            log(`Upload error: ${err.message}`);
            recSendBtn.disabled = false;
        }
    });

    recDiscardBtn.addEventListener('click', () => {
        recChunks = [];
        recWavBlob = null;
        recPlayer.pause();
        recPlayer.classList.add('hidden');
        recTimer.textContent = '0.0s';
        recPreviewBtn.disabled = true;
        recSendBtn.disabled = true;
        recDiscardBtn.disabled = true;
        log('Recording discarded');
    });

    // --- Live Real-Time Mic Streaming (AudioWorklet 40 ms / 1,280 B frames) ---
    async function startLiveMic() {
        if (liveActive) return;
        liveActive = true;
        liveFramesSent = 0;
        pttBtn.classList.add('btn-live-active');
        liveToggleBtn.textContent = `Live Toggle: ${liveToggleOn ? 'ON' : 'OFF'}`;

        try {
            liveWs = new WebSocket(`ws://${window.location.host}/ws/live-audio`);
            liveWs.binaryType = 'arraybuffer';
            await new Promise((resolve, reject) => {
                liveWs.onopen = () => {
                    liveWs.send(JSON.stringify({ type: 'start' }));
                };
                liveWs.onmessage = (ev) => {
                    const msg = JSON.parse(ev.data);
                    if (msg.type === 'live_ready') resolve();
                    if (msg.type === 'live_error') reject(new Error(msg.error));
                };
                liveWs.onerror = () => reject(new Error('Live WS connection failed'));
            });

            liveStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
            liveCtx = new AudioContext();
            await liveCtx.audioWorklet.addModule('/audio-worklet-processor.js');
            const src = liveCtx.createMediaStreamSource(liveStream);
            liveWorklet = new AudioWorkletNode(liveCtx, 'pcm16k-worklet');
            liveWorklet.port.onmessage = (ev) => {
                if (ev.data.type === 'frame') {
                    vuFill.style.width = `${Math.min(100, Math.round(ev.data.vu * 140))}%`;
                    if (liveWs && liveWs.readyState === WebSocket.OPEN) {
                        liveWs.send(ev.data.buffer);
                        liveFramesSent++;
                        liveStats.textContent = `LIVE • ${liveFramesSent} frames (40ms)`;
                    }
                }
            };
            src.connect(liveWorklet);
            log('Live microphone streaming to CYD');
        } catch (err) {
            log(`Live mic error: ${err.message}`);
            stopLiveMic();
        }
    }

    function stopLiveMic() {
        liveActive = false;
        liveToggleOn = false;
        pttBtn.classList.remove('btn-live-active');
        liveToggleBtn.textContent = 'Live Toggle: OFF';
        vuFill.style.width = '0%';
        liveStats.textContent = 'Hold Spacebar or PTT';

        if (liveWorklet) { liveWorklet.disconnect(); liveWorklet = null; }
        if (liveStream) { liveStream.getTracks().forEach(t => t.stop()); liveStream = null; }
        if (liveCtx) { liveCtx.close(); liveCtx = null; }
        if (liveWs) {
            try {
                if (liveWs.readyState === WebSocket.OPEN) {
                    liveWs.send(JSON.stringify({ type: 'stop' }));
                }
                liveWs.close();
            } catch {}
            liveWs = null;
        }
    }

    pttBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); startLiveMic(); });
    window.addEventListener('pointerup', () => { if (liveActive && !liveToggleOn && !spaceHeld) stopLiveMic(); });

    liveToggleBtn.addEventListener('click', () => {
        if (liveToggleOn) {
            stopLiveMic();
        } else {
            liveToggleOn = true;
            startLiveMic();
        }
    });

    window.addEventListener('keydown', (e) => {
        if (e.code === 'Space' && !e.repeat && !['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(document.activeElement.tagName)) {
            e.preventDefault();
            spaceHeld = true;
            startLiveMic();
        }
    });
    window.addEventListener('keyup', (e) => {
        if (e.code === 'Space' && spaceHeld) {
            e.preventDefault();
            spaceHeld = false;
            if (!liveToggleOn) stopLiveMic();
        }
    });

    // --- Hardware Config, MAC Lock, DPAPI PIN, Shift Lock ---
    applyCfgBtn.addEventListener('click', async () => {
        try {
            await apiPost('/api/bridge/config', {
                volume_pct: Number(volInput.value),
                brightness_pct: Number(briInput.value),
                save: true
            });
            log('Saved volume & brightness to CYD');
        } catch (err) {
            log(`Config error: ${err.message}`);
        }
    });

    lockMacBtn.addEventListener('click', async () => {
        try {
            await apiPost('/api/bridge/config', { lock_mac: true });
            log('Locked CYD MAC allowlist to connected USB dongle');
        } catch (err) {
            log(`MAC lock error: ${err.message}`);
        }
    });

    savePinBtn.addEventListener('click', async () => {
        const pin = newPinInput.value;
        if (pin.length < 4) return log('PIN must be at least 4 characters');
        try {
            const res = await apiPost('/api/bridge/pin', { pin });
            newPinInput.value = '';
            log(`Bridge PIN saved (${res.store})`);
        } catch (err) {
            log(`PIN error: ${err.message}`);
        }
    });

    lockBtn.addEventListener('click', () => {
        apiPost('/api/bridge/shift-lock', { action: 'lock' }).catch(() => {});
    });

    unlockBtn.addEventListener('click', async () => {
        try {
            unlockErr.textContent = '';
            await apiPost('/api/bridge/shift-lock', { action: 'unlock', pin: unlockPinInput.value });
            unlockPinInput.value = '';
        } catch (err) {
            unlockErr.textContent = err.message === 'wrong_pin' ? 'Incorrect PIN' : err.message;
        }
    });

    // Initial load
    fetch('/api/bridge/status')
        .then(r => r.json())
        .then(applyStatusSnapshot)
        .catch(() => {});
    connectUiSocket();
})();
