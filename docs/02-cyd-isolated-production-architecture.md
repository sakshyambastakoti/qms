# CYD (`ESP32-2432S028R`) Isolated Dual-Wi-Fi Production Architecture & Runbook

**Hardware Target:** CYD (`ESP32-2432S028R`, 4MB Flash, `2.8"` `320×240` TFT, Onboard `SC8002B`/`FM8002E` + `P4` Speaker on `GPIO 26`, `XPT2046` Touch, MicroSD)  
**Architecture Specification:** [nedded artichure](file:///d:/QMS/nedded%20artichure)  
**Firmware Root:** [queue_controller](file:///d:/QMS/firmware/queue_controller/queue_controller.ino)  
**PC Local Bridge & UI:** [bridge/server.js](file:///d:/QMS/bridge/server.js)

---

## 1. End-to-End Architecture Overview

```mermaid
flowchart LR
    UI["Browser Shell UI\nhttp://displaysystem.localhost:8787\n(Secure Context + AudioWorklet)"] <-->|"127.0.0.1:8787\nHTTP + WS (Host/Origin Locked)"| BRIDGE["Node.js Local Bridge\nDPAPI PIN + 3s Watchdog + Voice PCM"]
    BRIDGE <-->|"ESP-LINK (192.168.147.2/24)\nNo GW, No DNS, Metric 500"| CYD["CYD SoftAP (192.168.147.1/24)\nCh 11, WPA2, Option 3 Suppressed, MAC Lock"]
    OFFICE["Office Network / Ticketing App"] <-->|"Wi-Fi / Ethernet (5 GHz)\nDefault Route 0.0.0.0/0"| PC_NET["Counter PC Office Adapter"]
```

### Core Guarantees
- **RF & Routing Isolation:** Counter PC acts as a multihomed host with IP forwarding disabled. Office traffic uses the office adapter (`5 GHz` / Ethernet); display/audio traffic routes over `ESP-LINK` (`192.168.147.0/24`, no gateway, no DNS, metric `500`).
- **CYD Hardware Adaptation:**
  - `display_set_token(const char* text)` drives the `TFT_eSPI` 7-segment renderer on Core 1 (`HSPI`, `40 kHz` ultrasonic backlight PWM on `GPIO 21` to prevent speaker buzz).
  - Standardized **16 kHz, 16-bit signed LE mono PCM** streams over Core 0 (`esp_http_server` + `CONFIG_HTTPD_WS_SUPPORT`) into a **32 KB FreeRTOS `RINGBUF_TYPE_BYTEBUF`** with a **160 ms (5,120-byte) jitter pre-roll**.
  - Core 1 high-priority audio task reads from the ring buffer and drives **`GPIO 26` (`DAC_CHANNEL_2` ONLY)** with `tx_desc_auto_clear = true`, `dma_buf_count = 8`, `dma_buf_len = 256`, anti-clipping headroom (`volumePct`), and high-Z idle (`pinMode(26, INPUT)`). `GPIO 25` (Touch CLK) is never touched.
- **Stateless, Power-Cut-Proof Design:**
  - Zero flash/NVS writes during token updates. Tokens live only in RAM; CYD boots cleanly to `---`.
  - Idempotent exact string tokens (`"343"`, `"A12"`, `"B045"`) with `request_id` deduplication.
  - **5-second hardware Task Watchdog Timer (TWDT)** monitors both Core 1 `loop()` and the Core 1 audio task.
- **Four-Layer Security:**
  1. **L2 Wi-Fi:** WPA2-PSK (16+ chars), visible SSID, Channel 11, `max_connection = 1`, MAC allowlist enforced via `esp_wifi_deauth_sta`.
  2. **Localhost Boundary:** Bridge binds strictly to `127.0.0.1:8787` and rejects requests unless `Host == displaysystem.localhost:8787` and `Origin == http://displaysystem.localhost:8787` (on mutating/WS requests).
  3. **Challenge-Response ESP API:** NVS stores 16-byte CSPRNG `salt` + `SHA256(pin + salt)`. `GET /api/challenge` returns a 15s single-use CSPRNG `nonce`; `POST /api/auth` verifies `HMAC-SHA256(secret, nonce)` in constant time and enforces 5-failure lockout (60s doubling up to 600s -> HTTP `429`).
  4. **PC DPAPI + Shift Lock:** Bridge stores the PIN encrypted via Windows DPAPI (`LocalMachine`) and transparently re-authenticates + retries once with the same `request_id` after any ESP `401` (power cut). Browser UI provides an optional desk shift-lock modal.

---

## 2. CYD ESP32 API Contract (`192.168.147.1`)

| Method / Endpoint | Auth | Description |
| --- | --- | --- |
| `GET /api/health` | None | Returns `ok`, `token`, `counter`, `uptime_s`, `audio_busy`, `ring_used`, `client_connected`, `mac_locked`, `auth_locked`, `free_heap`, `fw_version`. |
| `GET /api/challenge` | Rate-limited | Returns 15s one-time 16-byte CSPRNG `nonce` (hex) and `salt` (hex). |
| `POST /api/auth` | HMAC proof | Verifies `{"hmac":"..."}` constant-time; returns RAM-only 32-byte `session_token` or `401`/`429`. |
| `POST /api/token` | `X-Session-Token` | Updates `display_set_token(token)` with idempotent `request_id` deduplication. |
| `POST /api/audio/clip` | `X-Session-Token` | Streams 16 kHz 16-bit LE mono PCM into the 32 KB ring buffer (optional `X-Request-Id` deduplication). |
| `POST /api/config` | `X-Session-Token` | Updates `volume_pct`, `brightness_pct`, `counter_label`, `chime`, or `lock_mac`. |
| `WS /ws/audio` | First JSON frame or header | Authenticates via `{"type":"auth","session_token":"..."}` then streams binary 40 ms (1,280-byte) PCM frames. |

---

## 3. Step-by-Step Deployment Runbook

### Phase 0: Pre-Deployment Audit
```powershell
powershell -ExecutionPolicy Bypass -File d:\QMS\scripts\phase0_audit.ps1
```

### Phase 1: Flash & Provision CYD Firmware
```powershell
cd d:\QMS\firmware\queue_controller
C:\Users\ACER\.platformio\penv\Scripts\pio.exe run -t upload
C:\Users\ACER\.platformio\penv\Scripts\pio.exe device monitor -b 115200
```
In the Serial Monitor (`115200` baud), provision the PIN, SoftAP passphrase, and USB dongle MAC:
```text
SET_PIN YourStrongPinHere
SET_AP TOK-DISPLAY-01 Your16PlusCharRandomPassphrase
SET_MAC AA:BB:CC:DD:EE:FF
STATUS
```
*(Hold the CYD `BOOT` button on GPIO 0 for 3 seconds anytime to temporarily open the MAC pairing window if swapping the USB Wi-Fi dongle.)*

### Phase 2: Configure Windows `ESP-LINK` & WCM Policies (Admin PowerShell)
Connect the USB Wi-Fi dongle (on a 0.5–1 m USB 2.0 extension cable) to `TOK-DISPLAY-01`, disable **Random hardware addresses** in Windows Wi-Fi settings, then run:
```powershell
powershell -ExecutionPolicy Bypass -File d:\QMS\scripts\phase1_setup_esp_link.ps1 -OfficeSsid "YourOfficeSSID"
```

### Phase 3: Provision Bridge DPAPI PIN, Offline Voices & NSSM Service
```powershell
# 1. Generate offline 16 kHz PCM voice packs (en-female, en-male)
powershell -ExecutionPolicy Bypass -File d:\QMS\bridge\tools\build_voice_packs.ps1

# 2. Store ESP PIN encrypted via Windows DPAPI
node d:\QMS\bridge\server.js --set-pin YourStrongPinHere

# 3. Install auto-starting Delayed-Start Windows Service (Admin PowerShell)
powershell -ExecutionPolicy Bypass -File d:\QMS\scripts\install_nssm_service.ps1
```

### Phase 4: Launch Counter Shell UI
```powershell
powershell -ExecutionPolicy Bypass -File d:\QMS\scripts\launch_shell_ui.ps1
```
Open `http://displaysystem.localhost:8787` (verify `window.isSecureContext === true` in DevTools Console).

### Phase 5: Automated & Live Chaos Verification
```powershell
# Automated mock-ESP & security/audio/DPAPI test suite
npm --prefix d:\QMS\bridge test

# Live chaos test against connected CYD hardware
powershell -ExecutionPolicy Bypass -File d:\QMS\scripts\chaos_test.ps1
```
