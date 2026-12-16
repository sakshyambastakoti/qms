# QMS CYD Isolated SoftAP Production Firmware (`ESP32-2432S028R`, 4MB Flash)

Production modular PlatformIO + `.ino` firmware for the Cheap Yellow Display (CYD) QMS node, paired with the PC Local Bridge (`d:\QMS\bridge`) and Windows `ESP-LINK` multihoming setup (`d:\QMS\scripts`).

## Implemented Architecture Features
- **Isolated SoftAP (`192.168.147.1/24`):** Channel `11`, visible SSID (`TOK-DISPLAY-01`), WPA2-PSK, `max_connection = 1`, `WiFi.setSleep(false)`, **DHCP Option 3 suppressed** (`ESP_NETIF_ROUTER_SOLICITATION_ADDRESS = 0`), and **MAC allowlist deauth** on `ARDUINO_EVENT_WIFI_AP_STACONNECTED`.
- **Four-Layer Security:** NVS stores only 16-byte CSPRNG `salt` + `SHA256(pin + salt)`. Exposes `GET /api/challenge` (15s CSPRNG nonce) and `POST /api/auth` (constant-time HMAC-SHA256 verify, 5-fail exponential lockout `60s..600s` returning HTTP `429`, RAM-only 32-byte `X-Session-Token`).
- **Stateless, Power-Cut-Proof Display:** Boots cleanly to `---` (zero flash writes during operation), exposes `display_set_token(const char* text)`, supports string tokens (`343`, `A12`, `B045`), and deduplicates `request_id` replays in RAM.
- **16 kHz PCM Ring-Buffer Audio (`GPIO 26` DAC2 ONLY):** Core-0 `esp_http_server` (`POST /api/audio/clip` and `WS /ws/audio` with first-frame JSON auth) feeds a **32 KB FreeRTOS `RINGBUF_TYPE_BYTEBUF`** with **160 ms (5,120-byte) jitter pre-roll**; Core-1 audio task drives `I2S_NUM_0` (`dma_buf_count = 8`, `dma_buf_len = 256`, `tx_desc_auto_clear = true`) on `GPIO 26` only (never touching `GPIO 25` Touch CLK).
- **5-Second Hardware TWDT & Dual-OTA:** `esp_task_wdt_init(5, true)` monitors both Core-1 `loop()` and the Core-1 audio task on `min_spiffs.csv` (`~1.9MB` `app0` + `app1`).

## Build, Flash & Serial Provisioning
```powershell
cd d:\QMS\firmware\queue_controller
pio run
pio run -t upload
pio device monitor -b 115200
```
Serial provisioning commands (`115200` baud): `HELP`, `STATUS`, `SET_MAC AA:BB:CC:DD:EE:FF`, `CLEAR_MAC`, `SET_PIN <pin>`, `SET_AP <ssid> <pass>`, `SET_VOL <0-100>`, `CHIME`, `REBOOT`.
