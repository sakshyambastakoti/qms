import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DEFAULT_DATA_PATH = path.resolve(import.meta.dirname, '..', 'data', 'qms_state.json');

function createDefaultState() {
    return {
        organizationName: 'Queue Service Center',
        services: [
            {
                id: 'general',
                name: 'General Inquiry',
                prefix: 'A',
                nextNumber: 1,
                padding: 3,
                priority: false,
                active: true,
                color: '#2563eb'
            },
            {
                id: 'billing',
                name: 'Billing & Cashier',
                prefix: 'B',
                nextNumber: 1,
                padding: 3,
                priority: false,
                active: true,
                color: '#0d9488'
            },
            {
                id: 'priority',
                name: 'Priority / VIP',
                prefix: 'P',
                nextNumber: 1,
                padding: 3,
                priority: true,
                active: true,
                color: '#d97706'
            }
        ],
        counters: [
            { id: 'c1', number: '01', name: 'Counter 1', active: true },
            { id: 'c2', number: '02', name: 'Counter 2', active: true },
            { id: 'c3', number: '03', name: 'Counter 3', active: true }
        ],
        tickets: [],
        history: [],
        settings: {
            autoAnnounce: true,
            autoChime: true,
            defaultVoice: 'en-female',
            volumePct: 40,
            brightnessPct: 100,
            counterLabel: 'COUNTER'
        }
    };
}

export class QmsStore {
    constructor(options = {}) {
        this.persist = options.persist !== false;
        this.filePath = options.filePath || DEFAULT_DATA_PATH;
        this.state = this._load();
    }

    _load() {
        const base = createDefaultState();
        if (!this.persist || !fs.existsSync(this.filePath)) {
            return base;
        }
        try {
            const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
            return {
                organizationName: typeof raw.organizationName === 'string' && raw.organizationName.trim()
                    ? raw.organizationName.trim()
                    : base.organizationName,
                services: Array.isArray(raw.services) && raw.services.length > 0 ? raw.services : base.services,
                counters: Array.isArray(raw.counters) && raw.counters.length > 0 ? raw.counters : base.counters,
                tickets: Array.isArray(raw.tickets) ? raw.tickets : [],
                history: Array.isArray(raw.history) ? raw.history : [],
                settings: { ...base.settings, ...(raw.settings || {}) }
            };
        } catch {
            return base;
        }
    }

    _save() {
        if (!this.persist) return;
        const dir = path.dirname(this.filePath);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        const tmp = `${this.filePath}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
        fs.renameSync(tmp, this.filePath);
    }

    _computeStats() {
        const waiting = this.state.tickets.filter(t => t.status === 'waiting');
        const serving = this.state.tickets.filter(t => t.status === 'serving');
        const completed = this.state.history.filter(h => h.status === 'completed');
        const noshow = this.state.history.filter(h => h.status === 'noshow');

        const waitSamples = this.state.history
            .filter(h => h.calledAt && h.createdAt && h.calledAt >= h.createdAt)
            .map(h => h.calledAt - h.createdAt);

        const avgWaitMs = waitSamples.length > 0
            ? Math.round(waitSamples.reduce((a, b) => a + b, 0) / waitSamples.length)
            : 0;

        return {
            waitingCount: waiting.length,
            servingCount: serving.length,
            servedToday: completed.length,
            noshowCount: noshow.length,
            avgWaitSec: Math.round(avgWaitMs / 1000)
        };
    }

    getSnapshot() {
        return {
            organizationName: this.state.organizationName,
            services: this.state.services,
            counters: this.state.counters,
            tickets: this.state.tickets,
            history: this.state.history.slice(0, 100),
            settings: this.state.settings,
            stats: this._computeStats()
        };
    }

    _archiveTicket(ticket) {
        this.state.history.unshift({
            id: ticket.id,
            token: ticket.token,
            serviceId: ticket.serviceId,
            serviceName: ticket.serviceName,
            priority: ticket.priority,
            status: ticket.status,
            counter: ticket.counter,
            createdAt: ticket.createdAt,
            calledAt: ticket.calledAt,
            completedAt: ticket.completedAt || Date.now(),
            note: ticket.note || ''
        });
        if (this.state.history.length > 200) {
            this.state.history.length = 200;
        }
    }

    issueTicket({ serviceId, priority, note } = {}) {
        const svc = this.state.services.find(s => s.id === serviceId && s.active)
            || this.state.services.find(s => s.active)
            || this.state.services[0];

        if (!svc) {
            throw new Error('No active service configured');
        }

        const seq = Math.max(1, Number(svc.nextNumber) || 1);
        const pad = Math.min(4, Math.max(2, Number(svc.padding) || 3));
        const prefix = String(svc.prefix || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2);
        const token = `${prefix}${String(seq).padStart(pad, '0')}`;
        svc.nextNumber = seq + 1;

        const ticket = {
            id: crypto.randomBytes(6).toString('hex'),
            token,
            serviceId: svc.id,
            serviceName: svc.name,
            color: svc.color || '#2563eb',
            priority: priority !== undefined ? Boolean(priority) : Boolean(svc.priority),
            status: 'waiting',
            counter: null,
            createdAt: Date.now(),
            calledAt: null,
            completedAt: null,
            note: String(note || '').trim().slice(0, 80)
        };

        this.state.tickets.push(ticket);
        this._save();
        return ticket;
    }

    _completeActiveOnCounter(counterStr) {
        const now = Date.now();
        const remaining = [];
        for (const t of this.state.tickets) {
            if (t.status === 'serving' && t.counter === counterStr) {
                t.status = 'completed';
                t.completedAt = now;
                this._archiveTicket(t);
            } else {
                remaining.push(t);
            }
        }
        this.state.tickets = remaining;
    }

    callNext({ counter = '01', serviceId = 'all' } = {}) {
        const counterStr = String(counter || '01').trim() || '01';
        const waiting = this.state.tickets.filter(t =>
            t.status === 'waiting' && (serviceId === 'all' || !serviceId || t.serviceId === serviceId)
        );
        if (waiting.length === 0) {
            return null;
        }

        waiting.sort((a, b) => {
            if (a.priority !== b.priority) return a.priority ? -1 : 1;
            return a.createdAt - b.createdAt;
        });

        const nextTicket = waiting[0];
        this._completeActiveOnCounter(counterStr);

        nextTicket.status = 'serving';
        nextTicket.counter = counterStr;
        nextTicket.calledAt = Date.now();
        this._save();
        return nextTicket;
    }

    callTicket(ticketId, { counter = '01' } = {}) {
        const counterStr = String(counter || '01').trim() || '01';
        const target = this.state.tickets.find(t => t.id === ticketId);
        if (!target) {
            throw new Error('Ticket not found');
        }
        if (target.status === 'serving' && target.counter === counterStr) {
            target.calledAt = target.calledAt || Date.now();
            this._save();
            return target;
        }
        this._completeActiveOnCounter(counterStr);
        const refreshed = this.state.tickets.find(t => t.id === ticketId);
        refreshed.status = 'serving';
        refreshed.counter = counterStr;
        refreshed.calledAt = Date.now();
        this._save();
        return refreshed;
    }

    updateTicketStatus(ticketId, status) {
        const allowed = new Set(['completed', 'noshow', 'cancelled', 'waiting']);
        if (!allowed.has(status)) {
            throw new Error('Invalid ticket status');
        }
        const idx = this.state.tickets.findIndex(t => t.id === ticketId);
        if (idx === -1) {
            throw new Error('Ticket not found');
        }
        const ticket = this.state.tickets[idx];
        if (status === 'waiting') {
            ticket.status = 'waiting';
            ticket.counter = null;
            ticket.calledAt = null;
            this._save();
            return ticket;
        }

        ticket.status = status;
        ticket.completedAt = Date.now();
        this.state.tickets.splice(idx, 1);
        this._archiveTicket(ticket);
        this._save();
        return ticket;
    }

    completeCounterServing(counterStr) {
        const c = String(counterStr || '01').trim() || '01';
        this._completeActiveOnCounter(c);
        this._save();
    }

    saveService(payload) {
        const name = String(payload.name || '').trim().slice(0, 40);
        if (!name) throw new Error('Service name is required');
        const prefix = String(payload.prefix || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2);
        const nextNumber = Math.max(1, parseInt(payload.nextNumber, 10) || 1);
        const padding = Math.min(4, Math.max(2, parseInt(payload.padding, 10) || 3));
        const priority = Boolean(payload.priority);
        const active = payload.active !== false;
        const color = /^#[0-9a-fA-F]{6}$/.test(String(payload.color || '')) ? payload.color : '#2563eb';

        const existing = payload.id ? this.state.services.find(s => s.id === payload.id) : null;
        if (existing) {
            existing.name = name;
            existing.prefix = prefix;
            existing.nextNumber = nextNumber;
            existing.padding = padding;
            existing.priority = priority;
            existing.active = active;
            existing.color = color;
            this._save();
            return existing;
        }

        const svc = {
            id: crypto.randomBytes(4).toString('hex'),
            name,
            prefix,
            nextNumber,
            padding,
            priority,
            active,
            color
        };
        this.state.services.push(svc);
        this._save();
        return svc;
    }

    deleteService(id) {
        if (this.state.services.length <= 1) {
            throw new Error('At least one service must remain');
        }
        const idx = this.state.services.findIndex(s => s.id === id);
        if (idx === -1) throw new Error('Service not found');
        this.state.services.splice(idx, 1);
        this._save();
    }

    saveCounter(payload) {
        const number = String(payload.number || '').trim().slice(0, 4);
        const name = String(payload.name || '').trim().slice(0, 32) || `Counter ${number}`;
        if (!number) throw new Error('Counter number is required');

        const existing = payload.id ? this.state.counters.find(c => c.id === payload.id) : null;
        if (existing) {
            existing.number = number;
            existing.name = name;
            existing.active = payload.active !== false;
            this._save();
            return existing;
        }

        const ctr = {
            id: crypto.randomBytes(4).toString('hex'),
            number,
            name,
            active: payload.active !== false
        };
        this.state.counters.push(ctr);
        this._save();
        return ctr;
    }

    deleteCounter(id) {
        if (this.state.counters.length <= 1) {
            throw new Error('At least one counter must remain');
        }
        const idx = this.state.counters.findIndex(c => c.id === id);
        if (idx === -1) throw new Error('Counter not found');
        this.state.counters.splice(idx, 1);
        this._save();
    }

    updateSettings(payload = {}) {
        if (typeof payload.organizationName === 'string' && payload.organizationName.trim()) {
            this.state.organizationName = payload.organizationName.trim().slice(0, 60);
        }
        if (payload.autoAnnounce !== undefined) {
            this.state.settings.autoAnnounce = Boolean(payload.autoAnnounce);
        }
        if (payload.autoChime !== undefined) {
            this.state.settings.autoChime = Boolean(payload.autoChime);
        }
        if (typeof payload.defaultVoice === 'string' && payload.defaultVoice.trim()) {
            this.state.settings.defaultVoice = payload.defaultVoice.trim();
        }
        if (payload.volumePct !== undefined && Number.isFinite(Number(payload.volumePct))) {
            this.state.settings.volumePct = Math.min(100, Math.max(0, Math.round(Number(payload.volumePct))));
        }
        if (payload.brightnessPct !== undefined && Number.isFinite(Number(payload.brightnessPct))) {
            this.state.settings.brightnessPct = Math.min(100, Math.max(10, Math.round(Number(payload.brightnessPct))));
        }
        if (typeof payload.counterLabel === 'string' && payload.counterLabel.trim()) {
            this.state.settings.counterLabel = payload.counterLabel.trim().slice(0, 12);
        }
        this._save();
        return this.state.settings;
    }

    resetDay({ clearHistory = false, resetSequences = true } = {}) {
        this.state.tickets = [];
        if (clearHistory) {
            this.state.history = [];
        }
        if (resetSequences) {
            for (const s of this.state.services) {
                s.nextNumber = 1;
            }
        }
        this._save();
    }
}
