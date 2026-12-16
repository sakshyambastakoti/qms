import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const DATA_DIR = path.resolve(import.meta.dirname, '..', 'data');
const PIN_FILE = path.join(DATA_DIR, 'pin.dpapi');

function ensureDataDir() {
    if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
    }
}

function runPowerShell(script, envVars = {}) {
    return execFileSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
        {
            encoding: 'utf8',
            env: { ...process.env, ...envVars },
            windowsHide: true
        }
    ).trim();
}

export function hasPinConfigured() {
    if (process.env.QMS_ESP_PIN) return true;
    return fs.existsSync(PIN_FILE);
}

export function savePinDpapi(pin) {
    if (typeof pin !== 'string' || pin.length < 4 || pin.length > 64) {
        throw new Error('PIN must be 4..64 characters');
    }
    ensureDataDir();

    if (process.platform !== 'win32') {
        // Non-Windows fallback: store with 0600 permissions
        fs.writeFileSync(PIN_FILE, Buffer.from(pin, 'utf8').toString('base64'), { mode: 0o600 });
        return { method: 'file-0600', path: PIN_FILE };
    }

    const psScript = `
        Add-Type -AssemblyName System.Security
        $plain = [System.Text.Encoding]::UTF8.GetBytes($env:QMS_RAW_PIN)
        $enc = [System.Security.Cryptography.ProtectedData]::Protect(
            $plain,
            $null,
            [System.Security.Cryptography.DataProtectionScope]::LocalMachine
        )
        [Convert]::ToBase64String($enc)
    `;
    const cipherB64 = runPowerShell(psScript, { QMS_RAW_PIN: pin });
    fs.writeFileSync(PIN_FILE, cipherB64 + '\n', 'utf8');

    // Restrict ACL to SYSTEM and Administrators (best-effort)
    try {
        execFileSync('icacls.exe', [
            PIN_FILE,
            '/inheritance:r',
            '/grant:r', 'SYSTEM:F',
            '/grant:r', 'Administrators:F',
            '/grant:r', `${process.env.USERNAME || 'Users'}:F`
        ], { windowsHide: true, stdio: 'ignore' });
    } catch {
        // Ignore if non-elevated user cannot strip ACLs
    }

    return { method: 'windows-dpapi-localmachine', path: PIN_FILE };
}

export function loadPinDpapi() {
    if (process.env.QMS_ESP_PIN) {
        return process.env.QMS_ESP_PIN;
    }
    if (!fs.existsSync(PIN_FILE)) {
        return null;
    }
    const content = fs.readFileSync(PIN_FILE, 'utf8').trim();
    if (!content) return null;

    if (process.platform !== 'win32') {
        return Buffer.from(content, 'base64').toString('utf8');
    }

    const psScript = `
        Add-Type -AssemblyName System.Security
        $enc = [Convert]::FromBase64String($env:QMS_CIPHER_B64)
        $plain = [System.Security.Cryptography.ProtectedData]::Unprotect(
            $enc,
            $null,
            [System.Security.Cryptography.DataProtectionScope]::LocalMachine
        )
        [System.Text.Encoding]::UTF8.GetString($plain)
    `;
    return runPowerShell(psScript, { QMS_CIPHER_B64: content });
}
