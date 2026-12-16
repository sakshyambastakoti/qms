(() => {
    // Navigation & Shell
    const orgTitle = document.getElementById('orgTitle');
    const pageTitle = document.getElementById('pageTitle');
    const pageSubtitle = document.getElementById('pageSubtitle');
    const navItems = document.querySelectorAll('.nav-item');
    const viewSections = {
        desk: document.getElementById('view-desk'),
        queue: document.getElementById('view-queue'),
        admin: document.getElementById('view-admin')
    };
    const navWaitBadge = document.getElementById('navWaitBadge');
    const toastBar = document.getElementById('toastBar');

    const connBadge = document.getElementById('connBadge');
    const connText = document.getElementById('connText');
    const themeToggleBtn = document.getElementById('themeToggleBtn');
    const lockBtn = document.getElementById('lockBtn');
    const activeCounterSelect = document.getElementById('activeCounterSelect');
    const voiceSelect = document.getElementById('voiceSelect');

    // Counter Desk Controls
    const quickIssueButtons = document.getElementById('quickIssueButtons');
    const servingCounterPill = document.getElementById('servingCounterPill');
    const displayedToken = document.getElementById('displayedToken');
    const servingServiceName = document.getElementById('servingServiceName');
    const servingTimer = document.getElementById('servingTimer');
    const servingNote = document.getElementById('servingNote');

    const callNextBtn = document.getElementById('callNextBtn');
    const recallBtn = document.getElementById('recallBtn');
    const completeBtn = document.getElementById('completeBtn');
    const noshowBtn = document.getElementById('noshowBtn');
    const chimeBtn = document.getElementById('chimeBtn');
    const clearBtn = document.getElementById('clearBtn');

    const announceToggle = document.getElementById('announceToggle');
    const tokenInput = document.getElementById('tokenInput');
    const sendBtn = document.getElementById('sendBtn');
    const nextManualBtn = document.getElementById('nextManualBtn');

    const deskWaitCount = document.getElementById('deskWaitCount');
    const deskServiceFilter = document.getElementById('deskServiceFilter');
    const deskQueueList = document.getElementById('deskQueueList');

    // PA & Audio Controls
    const ttsTextInput = document.getElementById('ttsTextInput');
    const ttsSendBtn = document.getElementById('ttsSendBtn');
    const pttBtn = document.getElementById('pttBtn');
    const liveToggleBtn = document.getElementById('liveToggleBtn');
    const vuFill = document.getElementById('vuFill');
    const liveStats = document.getElementById('liveStats');

    const recBtn = document.getElementById('recBtn');
    const recStopBtn = document.getElementById('recStopBtn');
    const recPreviewBtn = document.getElementById('recPreviewBtn');
    const recSendBtn = document.getElementById('recSendBtn');
    const recDiscardBtn = document.getElementById('recDiscardBtn');
    const recTimer = document.getElementById('recTimer');
    const recPlayer = document.getElementById('recPlayer');

    // Queue & Tickets View
    const kpiWaiting = document.getElementById('kpiWaiting');
    const kpiServing = document.getElementById('kpiServing');
    const kpiServed = document.getElementById('kpiServed');
    const kpiAvgWait = document.getElementById('kpiAvgWait');
    const issueTicketForm = document.getElementById('issueTicketForm');
    const issueServiceSelect = document.getElementById('issueServiceSelect');
    const issueNoteInput = document.getElementById('issueNoteInput');
    const issuePriorityCheck = document.getElementById('issuePriorityCheck');
    const issuedTicketSlip = document.getElementById('issuedTicketSlip');
    const slipToken = document.getElementById('slipToken');
    const slipCallNowBtn = document.getElementById('slipCallNowBtn');
    const fullQueueSubtitle = document.getElementById('fullQueueSubtitle');
    const fullQueueBody = document.getElementById('fullQueueBody');
    const historyTableBody = document.getElementById('historyTableBody');
    const exportCsvQuickBtn = document.getElementById('exportCsvQuickBtn');

    // Admin View
    const generalSettingsForm = document.getElementById('generalSettingsForm');
    const adminOrgName = document.getElementById('adminOrgName');
    const adminDefaultVoice = document.getElementById('adminDefaultVoice');
    const adminCounterLabel = document.getElementById('adminCounterLabel');
    const adminAutoAnnounce = document.getElementById('adminAutoAnnounce');

    const hardwareSettingsForm = document.getElementById('hardwareSettingsForm');
    const volInput = document.getElementById('volInput');
    const volValue = document.getElementById('volValue');
    const briInput = document.getElementById('briInput');
    const briValue = document.getElementById('briValue');

    const adminServicesBody = document.getElementById('adminServicesBody');
    const addServiceForm = document.getElementById('addServiceForm');
    const svcNameInput = document.getElementById('svcNameInput');
    const svcPrefixInput = document.getElementById('svcPrefixInput');
    const svcNextInput = document.getElementById('svcNextInput');
    const svcColorInput = document.getElementById('svcColorInput');
    const svcPriorityInput = document.getElementById('svcPriorityInput');

    const adminCountersBody = document.getElementById('adminCountersBody');
    const addCounterForm = document.getElementById('addCounterForm');
    const ctrNumInput = document.getElementById('ctrNumInput');
    const ctrNameInput = document.getElementById('ctrNameInput');

    const newPinInput = document.getElementById('newPinInput');
    const savePinBtn = document.getElementById('savePinBtn');
    const exportCsvAdminBtn = document.getElementById('exportCsvAdminBtn');
    const resetQueueBtn = document.getElementById('resetQueueBtn');
    const resetAllBtn = document.getElementById('resetAllBtn');

    // Lock Modal
    const lockOverlay = document.getElementById('lockOverlay');
    const unlockPinInput = document.getElementById('unlockPinInput');
    const unlockBtn = document.getElementById('unlockBtn');
    const unlockErr = document.getElementById('unlockErr');

    // State
    let qmsState = null;
    let voicesList = [];
    let lastSentToken = '---';
    let lastIssuedTicketId = null;
    let toastTimer = null;
    let uiWs = null;

    // Recording state
    let recCtx = null;
    let recStream = null;
    let recWorklet = null;
    let recChunks = [];
    let recWavBlob = null;
    let recTimerInt = null;
    let recStartedMs = 0;

    // Live mic streaming state
    let liveCtx = null;
    let liveStream = null;
    let liveWorklet = null;
    let liveWs = null;
    let liveActive = false;
    let liveToggleOn = false;
    let spaceHeld = false;
    let liveFramesSent = 0;

    const VIEW_META = {
        desk: {
            title: 'Counter Desk',
            subtitle: 'Call next customer, manage active service, and broadcast announcements'
        },
        queue: {
            title: 'Queue & Tickets',
            subtitle: 'Issue walk-in tickets, monitor wait times, and review call history'
        },
        admin: {
            title: 'Admin Panel',
            subtitle: 'Configure services, counter stations, display audio, and daily operations'
        }
    };

    function escapeHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function showToast(msg, kind = 'info') {
        clearTimeout(toastTimer);
        toastBar.textContent = msg;
        toastBar.className = `toast ${kind === 'error' ? 'toast-error' : (kind === 'success' ? 'toast-success' : '')}`;
        toastBar.classList.remove('hidden');
        toastTimer = setTimeout(() => {
            toastBar.classList.add('hidden');
        }, 4200);
    }

    function formatDuration(ms) {
        const sec = Math.max(0, Math.floor(ms / 1000));
        const m = Math.floor(sec / 60);
        const s = sec % 60;
        if (m >= 60) {
            const h = Math.floor(m / 60);
            return `${h}h ${m % 60}m`;
        }
        return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }

    function formatTimeShort(ts) {
        if (!ts) return '—';
        return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }

    async function apiPost(url, bodyObj = {}) {
        const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(bodyObj)
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            throw new Error(data.error || `Request failed (${res.status})`);
        }
        return data;
    }

    // --- Navigation ---
    function switchView(viewName) {
        for (const [key, sec] of Object.entries(viewSections)) {
            sec.classList.toggle('hidden', key !== viewName);
        }
        navItems.forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.view === viewName);
        });
        const meta = VIEW_META[viewName] || VIEW_META.desk;
        pageTitle.textContent = meta.title;
        pageSubtitle.textContent = meta.subtitle;
    }

    navItems.forEach((btn) => {
        btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    // --- Theme (Himalix Light / Dark) ---
    function applyTheme(theme) {
        const isDark = theme === 'dark';
        document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
        if (themeToggleBtn) {
            themeToggleBtn.textContent = isDark ? 'Light' : 'Dark';
        }
        try {
            localStorage.setItem('qms_theme', isDark ? 'dark' : 'light');
        } catch {}
    }

    try {
        applyTheme(localStorage.getItem('qms_theme') === 'dark' ? 'dark' : 'light');
    } catch {
        applyTheme('light');
    }

    if (themeToggleBtn) {
        themeToggleBtn.addEventListener('click', () => {
            const cur = document.documentElement.getAttribute('data-theme');
            applyTheme(cur === 'dark' ? 'light' : 'dark');
        });
    }

    // --- Rendering ---
    function getSelectedCounter() {
        return activeCounterSelect.value || '01';
    }

    function getWaitingTickets(filterServiceId = 'all') {
        if (!qmsState) return [];
        return qmsState.tickets
            .filter(t => t.status === 'waiting' && (filterServiceId === 'all' || t.serviceId === filterServiceId))
            .sort((a, b) => {
                if (a.priority !== b.priority) return a.priority ? -1 : 1;
                return a.createdAt - b.createdAt;
            });
    }

    function getActiveServingTicket() {
        if (!qmsState) return null;
        const ctr = getSelectedCounter();
        return qmsState.tickets.find(t => t.status === 'serving' && t.counter === ctr) || null;
    }

    function populateVoices(voices, currentVoice) {
        if (!Array.isArray(voices) || voices.length === 0) return;
        voicesList = voices;

        const fillSelect = (sel, selectedVal) => {
            const prev = sel.value;
            sel.innerHTML = '';
            for (const v of voices) {
                const opt = document.createElement('option');
                opt.value = v.id;
                opt.textContent = v.label;
                sel.appendChild(opt);
            }
            if (selectedVal && voices.some(v => v.id === selectedVal)) {
                sel.value = selectedVal;
            } else if (prev && voices.some(v => v.id === prev)) {
                sel.value = prev;
            }
        };

        fillSelect(voiceSelect, currentVoice);
        fillSelect(adminDefaultVoice, qmsState?.settings?.defaultVoice || currentVoice);
    }

    function renderQms() {
        if (!qmsState) return;
        const { organizationName, services, counters, history, settings, stats } = qmsState;

        orgTitle.textContent = organizationName || 'Himalix Labs';
        document.title = `${organizationName || 'Himalix Labs'} | Queue Management`;

        // Counters dropdown
        const prevCtr = activeCounterSelect.value;
        activeCounterSelect.innerHTML = '';
        for (const c of counters.filter(x => x.active !== false)) {
            const opt = document.createElement('option');
            opt.value = c.number;
            opt.textContent = `${c.name} (#${c.number})`;
            activeCounterSelect.appendChild(opt);
        }
        if (prevCtr && Array.from(activeCounterSelect.options).some(o => o.value === prevCtr)) {
            activeCounterSelect.value = prevCtr;
        }
        servingCounterPill.textContent = `Counter ${getSelectedCounter()}`;

        // Service selectors & quick issue buttons
        const activeServices = services.filter(s => s.active !== false);
        const prevFilter = deskServiceFilter.value || 'all';
        deskServiceFilter.innerHTML = '<option value="all">All Services</option>';
        const prevIssueSvc = issueServiceSelect.value;
        issueServiceSelect.innerHTML = '';
        quickIssueButtons.innerHTML = '';

        for (const s of activeServices) {
            const optF = document.createElement('option');
            optF.value = s.id;
            optF.textContent = `${s.name} (${s.prefix || '#'})`;
            deskServiceFilter.appendChild(optF);

            const optI = document.createElement('option');
            optI.value = s.id;
            optI.textContent = `${s.name} (${s.prefix || '#'})`;
            issueServiceSelect.appendChild(optI);

            const pillBtn = document.createElement('button');
            pillBtn.type = 'button';
            pillBtn.className = 'btn-issue-pill';
            pillBtn.innerHTML = `<span class="svc-dot" style="background:${escapeHtml(s.color || '#2563eb')}"></span>+ ${escapeHtml(s.name)} (${escapeHtml(s.prefix || '#')})`;
            pillBtn.addEventListener('click', () => handleIssueTicket({ serviceId: s.id }));
            quickIssueButtons.appendChild(pillBtn);
        }
        deskServiceFilter.value = Array.from(deskServiceFilter.options).some(o => o.value === prevFilter) ? prevFilter : 'all';
        if (prevIssueSvc && Array.from(issueServiceSelect.options).some(o => o.value === prevIssueSvc)) {
            issueServiceSelect.value = prevIssueSvc;
        }

        // Now Serving card
        const serving = getActiveServingTicket();
        if (serving) {
            displayedToken.textContent = serving.token;
            lastSentToken = serving.token;
            servingServiceName.textContent = `${serving.serviceName}${serving.priority ? ' • Priority' : ''}`;
            servingTimer.classList.remove('hidden');
            servingTimer.textContent = formatDuration(Date.now() - (serving.calledAt || Date.now()));
            if (serving.note) {
                servingNote.textContent = serving.note;
                servingNote.classList.remove('hidden');
            } else {
                servingNote.classList.add('hidden');
            }
        } else {
            servingServiceName.textContent = lastSentToken && lastSentToken !== '---'
                ? 'Manual Display Active'
                : 'Ready for next ticket';
            servingTimer.classList.add('hidden');
            servingNote.classList.add('hidden');
        }

        // Waiting Queue (Desk + Full Queue)
        const allWaiting = getWaitingTickets('all');
        const filteredWaiting = getWaitingTickets(deskServiceFilter.value);

        navWaitBadge.textContent = String(allWaiting.length);
        deskWaitCount.textContent = String(filteredWaiting.length);
        fullQueueSubtitle.textContent = `${allWaiting.length} waiting`;

        if (filteredWaiting.length > 0) {
            callNextBtn.textContent = `Call Next (${filteredWaiting.length})`;
        } else {
            callNextBtn.textContent = 'Next Token (+1)';
        }

        // Desk Queue List
        if (filteredWaiting.length === 0) {
            deskQueueList.innerHTML = '<div class="empty-state">No visitors waiting. Issue a ticket above or use Direct Token Dispatch.</div>';
        } else {
            deskQueueList.innerHTML = '';
            for (const t of filteredWaiting) {
                const row = document.createElement('div');
                row.className = 'queue-item';
                const waitStr = formatDuration(Date.now() - t.createdAt);
                row.innerHTML = `
                    <div class="queue-item-left">
                        <span class="queue-token" style="background:${escapeHtml(t.color || '#2563eb')}">${escapeHtml(t.token)}</span>
                        <div class="queue-meta">
                            <strong>${escapeHtml(t.serviceName)}${t.priority ? ' <span class="badge badge-priority">Priority</span>' : ''}</strong>
                            <span>Wait ${waitStr}${t.note ? ' • ' + escapeHtml(t.note) : ''}</span>
                        </div>
                    </div>
                    <div class="queue-item-actions">
                        <button type="button" class="btn btn-primary btn-sm" data-act="call">Call</button>
                        <button type="button" class="btn btn-outline btn-sm" data-act="noshow">Skip</button>
                    </div>
                `;
                row.querySelector('[data-act="call"]').addEventListener('click', () => handleCallTicket(t.id));
                row.querySelector('[data-act="noshow"]').addEventListener('click', () => handleTicketStatus(t.id, 'noshow'));
                deskQueueList.appendChild(row);
            }
        }

        // Full Queue Table
        if (allWaiting.length === 0) {
            fullQueueBody.innerHTML = '<tr><td colspan="5" class="muted-text" style="text-align:center;padding:18px">Waiting queue is empty</td></tr>';
        } else {
            fullQueueBody.innerHTML = '';
            for (const t of allWaiting) {
                const tr = document.createElement('tr');
                tr.innerHTML = `
                    <td><span class="queue-token" style="background:${escapeHtml(t.color || '#2563eb')}">${escapeHtml(t.token)}</span></td>
                    <td>${escapeHtml(t.serviceName)} ${t.priority ? '<span class="badge badge-priority">Priority</span>' : ''}</td>
                    <td>${escapeHtml(t.note || '—')}</td>
                    <td class="mono-sm">${formatDuration(Date.now() - t.createdAt)}</td>
                    <td class="text-right">
                        <button type="button" class="btn btn-primary btn-sm" data-act="call">Call</button>
                        <button type="button" class="btn btn-outline btn-sm" data-act="cancel">Cancel</button>
                    </td>
                `;
                tr.querySelector('[data-act="call"]').addEventListener('click', () => handleCallTicket(t.id));
                tr.querySelector('[data-act="cancel"]').addEventListener('click', () => handleTicketStatus(t.id, 'cancelled'));
                fullQueueBody.appendChild(tr);
            }
        }

        // KPI Cards
        kpiWaiting.textContent = String(stats.waitingCount || 0);
        kpiServing.textContent = String(stats.servingCount || 0);
        kpiServed.textContent = String(stats.servedToday || 0);
        kpiAvgWait.textContent = stats.avgWaitSec >= 60
            ? `${Math.floor(stats.avgWaitSec / 60)}m ${stats.avgWaitSec % 60}s`
            : `${stats.avgWaitSec || 0}s`;

        // History Table
        if (!history || history.length === 0) {
            historyTableBody.innerHTML = '<tr><td colspan="6" class="muted-text" style="text-align:center;padding:18px">No completed or skipped tickets yet</td></tr>';
        } else {
            historyTableBody.innerHTML = '';
            for (const h of history.slice(0, 30)) {
                const waitMs = h.calledAt && h.createdAt ? Math.max(0, h.calledAt - h.createdAt) : 0;
                const badgeClass = h.status === 'completed'
                    ? 'badge-completed'
                    : (h.status === 'noshow' ? 'badge-noshow' : 'badge-cancelled');
                const statusLabel = h.status === 'noshow' ? 'No-Show' : h.status.charAt(0).toUpperCase() + h.status.slice(1);
                const tr = document.createElement('tr');
                tr.innerHTML = `
                    <td><strong>${escapeHtml(h.token)}</strong></td>
                    <td>${escapeHtml(h.serviceName || '')}</td>
                    <td>${escapeHtml(h.counter || '—')}</td>
                    <td><span class="badge ${badgeClass}">${statusLabel}</span></td>
                    <td class="mono-sm">${h.calledAt ? formatDuration(waitMs) : '—'}</td>
                    <td class="mono-sm">${formatTimeShort(h.completedAt)}</td>
                `;
                historyTableBody.appendChild(tr);
            }
        }

        // Admin Settings Sync (avoid overwriting active inputs)
        if (document.activeElement !== adminOrgName) adminOrgName.value = organizationName || '';
        if (document.activeElement !== adminCounterLabel) adminCounterLabel.value = settings.counterLabel || 'COUNTER';
        adminAutoAnnounce.checked = settings.autoAnnounce !== false;
        announceToggle.checked = settings.autoAnnounce !== false;
        if (document.activeElement !== volInput && settings.volumePct !== undefined) {
            volInput.value = settings.volumePct;
            volValue.textContent = `${settings.volumePct}%`;
        }
        if (document.activeElement !== briInput && settings.brightnessPct !== undefined) {
            briInput.value = settings.brightnessPct;
            briValue.textContent = `${settings.brightnessPct}%`;
        }

        // Admin Services Table
        adminServicesBody.innerHTML = '';
        for (const s of services) {
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td>
                    <span class="svc-name-cell">
                        <span class="svc-dot" style="background:${escapeHtml(s.color || '#2563eb')}"></span>
                        ${escapeHtml(s.name)}
                    </span>
                </td>
                <td class="mono-sm">${escapeHtml(s.prefix || '—')}</td>
                <td class="mono-sm">${s.nextNumber}</td>
                <td>${s.priority ? '<span class="badge badge-priority">Priority</span>' : 'Standard'}</td>
                <td><span class="badge ${s.active !== false ? 'badge-active' : 'badge-inactive'}">${s.active !== false ? 'Active' : 'Paused'}</span></td>
                <td class="text-right">
                    <button type="button" class="btn btn-outline btn-sm" data-act="toggle">${s.active !== false ? 'Pause' : 'Enable'}</button>
                    <button type="button" class="btn btn-outline btn-sm" data-act="reset">Reset #1</button>
                    <button type="button" class="btn btn-outline-danger btn-sm" data-act="delete">Delete</button>
                </td>
            `;
            tr.querySelector('[data-act="toggle"]').addEventListener('click', async () => {
                try {
                    const res = await apiPost('/api/qms/admin/services', { ...s, active: s.active === false });
                    qmsState = res.qms;
                    renderQms();
                } catch (err) {
                    showToast(err.message, 'error');
                }
            });
            tr.querySelector('[data-act="reset"]').addEventListener('click', async () => {
                try {
                    const res = await apiPost('/api/qms/admin/services', { ...s, nextNumber: 1 });
                    qmsState = res.qms;
                    renderQms();
                    showToast(`Reset ${s.name} sequence to #1`, 'success');
                } catch (err) {
                    showToast(err.message, 'error');
                }
            });
            tr.querySelector('[data-act="delete"]').addEventListener('click', async () => {
                try {
                    const res = await apiPost('/api/qms/admin/services/delete', { id: s.id });
                    qmsState = res.qms;
                    renderQms();
                    showToast(`Removed service ${s.name}`);
                } catch (err) {
                    showToast(err.message, 'error');
                }
            });
            adminServicesBody.appendChild(tr);
        }

        // Admin Counters Table
        adminCountersBody.innerHTML = '';
        for (const c of counters) {
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td class="mono-sm">${escapeHtml(c.number)}</td>
                <td><strong>${escapeHtml(c.name)}</strong></td>
                <td class="text-right">
                    <button type="button" class="btn btn-outline-danger btn-sm" data-act="delete">Delete</button>
                </td>
            `;
            tr.querySelector('[data-act="delete"]').addEventListener('click', async () => {
                try {
                    const res = await apiPost('/api/qms/admin/counters/delete', { id: c.id });
                    qmsState = res.qms;
                    renderQms();
                    showToast(`Removed ${c.name}`);
                } catch (err) {
                    showToast(err.message, 'error');
                }
            });
            adminCountersBody.appendChild(tr);
        }
    }

    function applyStatusSnapshot(data) {
        const esp = data.esp || data;
        const bridge = data.bridge || data;

        const st = esp.status || 'disconnected';
        connBadge.className = `display-status status-${st}`;
        connText.textContent = st === 'online'
            ? 'Display Online'
            : (st === 'reconnecting' ? 'Display Connecting...' : 'Display Offline');

        const h = esp.lastHealth;
        if (h) {
            if (h.token && !getActiveServingTicket()) {
                displayedToken.textContent = h.token || '---';
            }
            if (document.activeElement !== volInput && h.volume_pct !== undefined) {
                volInput.value = h.volume_pct;
                volValue.textContent = `${h.volume_pct}%`;
            }
            if (document.activeElement !== briInput && h.brightness_pct !== undefined) {
                briInput.value = h.brightness_pct;
                briValue.textContent = `${h.brightness_pct}%`;
            }
        }

        if (bridge.qms) {
            qmsState = bridge.qms;
        }
        if (Array.isArray(bridge.voices)) {
            populateVoices(bridge.voices, bridge.currentVoice);
        }
        if (bridge.qms) {
            renderQms();
        }

        if (bridge.shiftLocked) {
            lockOverlay.classList.remove('hidden');
        } else {
            lockOverlay.classList.add('hidden');
        }
    }

    // Periodic timer tick for waiting & serving clocks
    setInterval(() => {
        if (qmsState) renderQms();
    }, 1000);

    // --- WebSocket UI Sync ---
    function connectUiSocket() {
        const wsUrl = `ws://${window.location.host}/ws/ui`;
        uiWs = new WebSocket(wsUrl);
        uiWs.onmessage = (ev) => {
            try {
                const msg = JSON.parse(ev.data);
                if (msg.type === 'status' || msg.type === 'disconnected') {
                    applyStatusSnapshot(msg.payload);
                } else if (msg.type === 'health') {
                    applyStatusSnapshot({ esp: { status: 'online', lastHealth: msg.payload }, bridge: {} });
                } else if (msg.type === 'qms') {
                    qmsState = msg.payload;
                    renderQms();
                } else if (msg.type === 'token') {
                    displayedToken.textContent = msg.payload.token;
                    lastSentToken = msg.payload.token;
                } else if (msg.type === 'audio_sent') {
                    showToast(`Announcement broadcast (${Math.round(msg.payload.bytes / 1024)} KB)`);
                } else if (msg.type === 'error') {
                    showToast(msg.payload.message, 'error');
                }
            } catch {
                // ignore malformed WS messages
            }
        };
        uiWs.onclose = () => {
            setTimeout(connectUiSocket, 2000);
        };
    }

    // --- Queue & Token Actions ---
    function incrementTokenString(tok) {
        const trimmed = String(tok || '').trim().toUpperCase();
        const m = trimmed.match(/^([A-Z]*)(\d+)$/);
        if (!m) return '0001';
        const prefix = m[1];
        const digits = m[2];
        const nextNum = parseInt(digits, 10) + 1;
        return prefix + String(nextNum).padStart(digits.length, '0');
    }

    async function dispatchManualToken(tokStr, { recall = false } = {}) {
        const token = String(tokStr || '').trim().toUpperCase();
        if (!token) return;
        try {
            await apiPost('/api/bridge/token', {
                token,
                counter: getSelectedCounter(),
                flash: true,
                announce: announceToggle.checked,
                voice: voiceSelect.value
            });
            lastSentToken = token;
            displayedToken.textContent = token;
            showToast(`${recall ? 'Recalled' : 'Called'} token ${token} to Counter ${getSelectedCounter()}`, 'success');
        } catch (err) {
            showToast(`Display unavailable: ${err.message}`, 'error');
        }
    }

    async function handleIssueTicket({ serviceId, priority, note } = {}) {
        try {
            const res = await apiPost('/api/qms/tickets', { serviceId, priority, note });
            qmsState = res.qms;
            renderQms();
            lastIssuedTicketId = res.ticket.id;
            slipToken.textContent = res.ticket.token;
            issuedTicketSlip.classList.remove('hidden');
            showToast(`Issued ticket ${res.ticket.token} (${res.ticket.serviceName})`, 'success');
        } catch (err) {
            showToast(err.message, 'error');
        }
    }

    async function handleCallNext() {
        const waiting = getWaitingTickets(deskServiceFilter.value);
        if (waiting.length === 0) {
            const nextTok = incrementTokenString(tokenInput.value);
            tokenInput.value = nextTok;
            await dispatchManualToken(nextTok);
            return;
        }
        try {
            const res = await apiPost('/api/qms/tickets/call-next', {
                counter: getSelectedCounter(),
                serviceId: deskServiceFilter.value,
                announce: announceToggle.checked,
                voice: voiceSelect.value
            });
            qmsState = res.qms;
            if (res.ticket) {
                lastSentToken = res.ticket.token;
                displayedToken.textContent = res.ticket.token;
                showToast(
                    res.displayDelivered
                        ? `Called ${res.ticket.token} to Counter ${getSelectedCounter()}`
                        : `Called ${res.ticket.token} (Display offline)`,
                    'success'
                );
            }
            renderQms();
        } catch (err) {
            showToast(err.message, 'error');
        }
    }

    async function handleCallTicket(ticketId) {
        try {
            const res = await apiPost('/api/qms/tickets/call', {
                ticketId,
                counter: getSelectedCounter(),
                announce: announceToggle.checked,
                voice: voiceSelect.value
            });
            qmsState = res.qms;
            if (res.ticket) {
                lastSentToken = res.ticket.token;
                displayedToken.textContent = res.ticket.token;
                showToast(
                    res.displayDelivered
                        ? `Called ${res.ticket.token} to Counter ${getSelectedCounter()}`
                        : `Called ${res.ticket.token} (Display offline)`,
                    'success'
                );
            }
            renderQms();
        } catch (err) {
            showToast(err.message, 'error');
        }
    }

    async function handleTicketStatus(ticketId, status) {
        try {
            const res = await apiPost('/api/qms/tickets/status', { ticketId, status });
            qmsState = res.qms;
            renderQms();
            showToast(`Ticket ${res.ticket.token} marked ${status === 'noshow' ? 'No-Show' : status}`);
        } catch (err) {
            showToast(err.message, 'error');
        }
    }

    callNextBtn.addEventListener('click', handleCallNext);

    recallBtn.addEventListener('click', async () => {
        const serving = getActiveServingTicket();
        if (serving) {
            await handleCallTicket(serving.id);
        } else {
            const tok = lastSentToken !== '---' ? lastSentToken : tokenInput.value;
            await dispatchManualToken(tok, { recall: true });
        }
    });

    completeBtn.addEventListener('click', async () => {
        const serving = getActiveServingTicket();
        if (serving) {
            await handleTicketStatus(serving.id, 'completed');
            displayedToken.textContent = '---';
            lastSentToken = '---';
        } else {
            clearBtn.click();
        }
    });

    noshowBtn.addEventListener('click', async () => {
        const serving = getActiveServingTicket();
        if (!serving) return showToast('No active ticket on this counter');
        await handleTicketStatus(serving.id, 'noshow');
        displayedToken.textContent = '---';
        lastSentToken = '---';
    });

    clearBtn.addEventListener('click', async () => {
        try {
            const res = await apiPost('/api/qms/tickets/clear', { counter: getSelectedCounter() });
            qmsState = res.qms;
            displayedToken.textContent = '---';
            lastSentToken = '---';
            renderQms();
            showToast('Cleared display');
        } catch (err) {
            showToast(err.message, 'error');
        }
    });

    chimeBtn.addEventListener('click', async () => {
        try {
            await apiPost('/api/bridge/config', { chime: true });
            showToast('Played attention chime');
        } catch (err) {
            showToast(`Display unavailable: ${err.message}`, 'error');
        }
    });

    sendBtn.addEventListener('click', () => dispatchManualToken(tokenInput.value));
    tokenInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') dispatchManualToken(tokenInput.value);
    });
    nextManualBtn.addEventListener('click', () => {
        const nextTok = incrementTokenString(tokenInput.value);
        tokenInput.value = nextTok;
        dispatchManualToken(nextTok);
    });

    activeCounterSelect.addEventListener('change', () => {
        apiPost('/api/bridge/config', { counter: getSelectedCounter() }).catch(() => {});
        renderQms();
    });

    voiceSelect.addEventListener('change', () => {
        apiPost('/api/bridge/config', { voice: voiceSelect.value }).catch(() => {});
    });

    deskServiceFilter.addEventListener('change', renderQms);

    // Queue View Form
    issueTicketForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        await handleIssueTicket({
            serviceId: issueServiceSelect.value,
            note: issueNoteInput.value,
            priority: issuePriorityCheck.checked ? true : undefined
        });
        issueNoteInput.value = '';
        issuePriorityCheck.checked = false;
    });

    slipCallNowBtn.addEventListener('click', () => {
        if (lastIssuedTicketId) {
            handleCallTicket(lastIssuedTicketId);
            switchView('desk');
        }
    });

    // --- Text-to-Speech Custom Announcement ---
    async function sendTtsAnnouncement() {
        const text = ttsTextInput.value.trim();
        if (!text) return;
        try {
            ttsSendBtn.disabled = true;
            await apiPost('/api/bridge/announce-text', { text, voice: voiceSelect.value });
            ttsTextInput.value = '';
            showToast('Voice announcement sent', 'success');
        } catch (err) {
            showToast(`Announcement error: ${err.message}`, 'error');
        } finally {
            ttsSendBtn.disabled = false;
        }
    }

    ttsSendBtn.addEventListener('click', sendTtsAnnouncement);
    ttsTextInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            sendTtsAnnouncement();
        }
    });

    // --- Record-and-Verify Panel ---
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

    function stopRecordingCapture() {
        clearInterval(recTimerInt);
        if (recWorklet) { recWorklet.disconnect(); recWorklet = null; }
        if (recStream) { recStream.getTracks().forEach(t => t.stop()); recStream = null; }
        if (recCtx) { recCtx.close(); recCtx = null; }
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
        } catch (err) {
            showToast(`Microphone error: ${err.message}`, 'error');
        }
    });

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
            showToast('Broadcasted recorded announcement', 'success');
            recDiscardBtn.click();
        } catch (err) {
            showToast(`Broadcast failed: ${err.message}`, 'error');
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
    });

    // --- Live Microphone PA Streaming ---
    async function startLiveMic() {
        if (liveActive) return;
        liveActive = true;
        liveFramesSent = 0;
        pttBtn.classList.add('btn-live-active');
        liveToggleBtn.textContent = `Live Mic: ${liveToggleOn ? 'ON' : 'OFF'}`;

        try {
            liveWs = new WebSocket(`ws://${window.location.host}/ws/live-audio`);
            liveWs.binaryType = 'arraybuffer';
            await new Promise((resolve, reject) => {
                liveWs.onopen = () => liveWs.send(JSON.stringify({ type: 'start' }));
                liveWs.onmessage = (ev) => {
                    const msg = JSON.parse(ev.data);
                    if (msg.type === 'live_ready') resolve();
                    if (msg.type === 'live_error') reject(new Error(msg.error));
                };
                liveWs.onerror = () => reject(new Error('Live audio connection failed'));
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
                        liveStats.textContent = 'LIVE ON AIR';
                    }
                }
            };
            src.connect(liveWorklet);
        } catch (err) {
            showToast(`Live microphone unavailable: ${err.message}`, 'error');
            stopLiveMic();
        }
    }

    function stopLiveMic() {
        liveActive = false;
        liveToggleOn = false;
        pttBtn.classList.remove('btn-live-active');
        liveToggleBtn.textContent = 'Live Mic: OFF';
        vuFill.style.width = '0%';
        liveStats.textContent = 'Spacebar or Hold PTT';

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

    // --- Admin Panel Handlers ---
    volInput.addEventListener('input', () => { volValue.textContent = `${volInput.value}%`; });
    briInput.addEventListener('input', () => { briValue.textContent = `${briInput.value}%`; });

    generalSettingsForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
            const res = await apiPost('/api/qms/admin/settings', {
                organizationName: adminOrgName.value,
                defaultVoice: adminDefaultVoice.value,
                counterLabel: adminCounterLabel.value,
                autoAnnounce: adminAutoAnnounce.checked
            });
            qmsState = res.qms;
            voiceSelect.value = adminDefaultVoice.value;
            renderQms();
            showToast('General settings saved', 'success');
        } catch (err) {
            showToast(err.message, 'error');
        }
    });

    hardwareSettingsForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
            const res = await apiPost('/api/qms/admin/settings', {
                volumePct: Number(volInput.value),
                brightnessPct: Number(briInput.value)
            });
            qmsState = res.qms;
            renderQms();
            showToast(
                res.displaySynced ? 'Display & audio settings saved' : 'Settings saved (will sync when display is online)',
                'success'
            );
        } catch (err) {
            showToast(err.message, 'error');
        }
    });

    addServiceForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
            const res = await apiPost('/api/qms/admin/services', {
                name: svcNameInput.value,
                prefix: svcPrefixInput.value,
                nextNumber: Number(svcNextInput.value) || 1,
                color: svcColorInput.value,
                priority: svcPriorityInput.checked,
                active: true
            });
            qmsState = res.qms;
            svcNameInput.value = '';
            svcPrefixInput.value = '';
            svcNextInput.value = '1';
            svcPriorityInput.checked = false;
            renderQms();
            showToast(`Added service ${res.service.name}`, 'success');
        } catch (err) {
            showToast(err.message, 'error');
        }
    });

    addCounterForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
            const res = await apiPost('/api/qms/admin/counters', {
                number: ctrNumInput.value,
                name: ctrNameInput.value,
                active: true
            });
            qmsState = res.qms;
            ctrNumInput.value = '';
            ctrNameInput.value = '';
            renderQms();
            showToast(`Added ${res.counter.name}`, 'success');
        } catch (err) {
            showToast(err.message, 'error');
        }
    });

    savePinBtn.addEventListener('click', async () => {
        const pin = newPinInput.value;
        if (pin.length < 4) return showToast('PIN must be at least 4 characters', 'error');
        try {
            await apiPost('/api/bridge/pin', { pin });
            newPinInput.value = '';
            showToast('Desk PIN updated', 'success');
        } catch (err) {
            showToast(err.message, 'error');
        }
    });

    function exportHistoryCsv() {
        if (!qmsState || !qmsState.history || qmsState.history.length === 0) {
            return showToast('No call history to export');
        }
        const rows = [['Token', 'Service', 'Counter', 'Status', 'WaitSeconds', 'CreatedAt', 'CalledAt', 'CompletedAt', 'Note']];
        for (const h of qmsState.history) {
            const waitSec = h.calledAt && h.createdAt ? Math.max(0, Math.round((h.calledAt - h.createdAt) / 1000)) : '';
            rows.push([
                h.token,
                h.serviceName || '',
                h.counter || '',
                h.status,
                waitSec,
                h.createdAt ? new Date(h.createdAt).toISOString() : '',
                h.calledAt ? new Date(h.calledAt).toISOString() : '',
                h.completedAt ? new Date(h.completedAt).toISOString() : '',
                h.note || ''
            ]);
        }
        const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `qms-log-${new Date().toISOString().slice(0, 10)}.csv`;
        a.click();
        showToast('Exported call log CSV', 'success');
    }

    exportCsvQuickBtn.addEventListener('click', exportHistoryCsv);
    exportCsvAdminBtn.addEventListener('click', exportHistoryCsv);

    resetQueueBtn.addEventListener('click', async () => {
        try {
            const res = await apiPost('/api/qms/admin/reset', { clearHistory: false, resetSequences: true });
            qmsState = res.qms;
            displayedToken.textContent = '---';
            lastSentToken = '---';
            renderQms();
            showToast('Cleared active queue and reset ticket sequences to #1', 'success');
        } catch (err) {
            showToast(err.message, 'error');
        }
    });

    resetAllBtn.addEventListener('click', async () => {
        try {
            const res = await apiPost('/api/qms/admin/reset', { clearHistory: true, resetSequences: true });
            qmsState = res.qms;
            displayedToken.textContent = '---';
            lastSentToken = '---';
            renderQms();
            showToast('Cleared queue, sequences, and service history', 'success');
        } catch (err) {
            showToast(err.message, 'error');
        }
    });

    // --- Shift Lock ---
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

    unlockPinInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') unlockBtn.click();
    });

    // --- Initial Boot ---
    fetch('/api/bridge/status')
        .then(r => r.json())
        .then(applyStatusSnapshot)
        .catch(() => {});
    connectUiSocket();
})();
