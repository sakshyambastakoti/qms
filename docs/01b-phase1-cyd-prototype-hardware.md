# Phase 1: CYD (`ESP32-2432S028R`) Prototype Hardware Documentation
## Intelligent Multi-Counter Queue Management System (QMS)

**Phase:** Phase 1 — Requirements & Hardware Architecture (Prototype Target)  
**Reference Specification:** [context](file:///d:/QMS/context)  
**Production Reference Doc:** [01-phase1-hardware-documentation.md](file:///d:/QMS/docs/01-phase1-hardware-documentation.md) (ESP32-S3 + TM1637 + MAX98357A)  
**Prototype Hardware Node:** CYD (`ESP32-2432S028R`) + Direct `P4` Speaker + Built-In MicroSD Card  

---

## 1. Purpose & Prototype Architecture Decision

For rapid Phase 1–6 prototyping, the **ESP32-2432S028R ("Cheap Yellow Display" / CYD)** consolidates four external modules onto a single pre-wired PCB:
1. **Controller:** `ESP32-WROOM-32` (Wi-Fi, dual-core, 4MB Flash)
2. **Display & Touch:** 2.8" `320×240` TFT (`ILI9341` / variant `ST7789`) + `XPT2046` resistive touch
3. **Local Audio Cache:** Onboard **MicroSD card slot** (VSPI)
4. **Audio Output:** Onboard **SC8002B / FM8002E** Class-AB mono amplifier + **P4** speaker connector

> [!NOTE]
> **Architecture Alignment:** The **PHP/MySQL backend** remains the single source of truth for queue state and token generation. The CYD acts strictly as a hardware execution endpoint (displaying tokens/status on the 2.8" TFT, caching audio clips on the MicroSD card, playing announcements over `P4`, and acknowledging playback to the PHP API).

---

## 2. CYD Hardware Block Diagram

```mermaid
flowchart LR
    PSU["5V DC >=1.5A USB Power"] -->|"USB-C / Micro-USB"| CYD_PWR["CYD 5V Rail & 3.3V LDO"]
    SERVER["PHP REST API + MySQL Server"] <-->|"Wi-Fi (HTTP/HTTPS + OTA)"| MCU["ESP32-WROOM-32 (on CYD)"]

    MCU -->|"HSPI (14,13,12,15,2) + BL(21)"| TFT["2.8 in TFT Display (320x240)"]
    MCU <-->|"Soft/Separate SPI (25,32,39,33,36)"| TOUCH["XPT2046 Touch (Optional)"]
    MCU <-->|"VSPI (18,23,19,5)"| SD["Built-In MicroSD Card (Audio Cache)"]
    MCU -->|"GPIO 26 (DAC2 Mono ONLY)"| AMP["Onboard SC8002B / FM8002E Amp"]
    AMP -->|"P4 (2-Pin 1.25mm JST)"| SPK["Speaker (8 Ohm 1W-2W / 4 Ohm 3W)"]
    MCU -->|"GPIO 4, 16, 17 (Active-Low)"| LED["Onboard RGB Status LED"]
```

---

## 3. Prototype Bill of Materials (BOM)

| Item | Component | Specification / Notes | Qty |
|---|---|---|---|
| 1 | Main Unit | **CYD (`ESP32-2432S028R`)** 2.8" TFT + Touch + MicroSD + Onboard Amp | 1 |
| 2 | Speaker | **8Ω 1W–2W** (or **4Ω 2W–3W**) speaker terminated with **2-pin 1.25mm pitch JST** plug for `P4` | 1 |
| 3 | MicroSD Card | **4GB – 32GB** FAT32-formatted microSD card (for cached WAV announcements) | 1 |
| 4 | Power Supply | **5V / 1.5A–2A** USB power adapter + data/power USB cable | 1 |
| 5 | Optional Status/Trigger | Pushbutton or external LED on `CN1` (`GPIO 27` / `GPIO 22`) if needed later | Optional |

No breadboard, level shifters, TM1637 display, or external MAX98357A wiring are required for the CYD prototype.

---

## 4. Complete CYD (`ESP32-2432S028R`) Pinout & Circuit Mapping

### 4.1 Internal Pre-Wired Buses (Fixed on PCB)

| Subsystem | Signal | ESP32 GPIO | Bus / Electrical Notes |
|---|---|---|---|
| **Speaker Amp (`SC8002B`/`FM8002E`)** | `AUDIO_IN` | **GPIO 26** | **DAC Channel 2** analog output; routed directly to amp input → `P4` JST |
| **TFT Display (`ILI9341` / `ST7789`)** | `TFT_CS` | **GPIO 15** | HSPI Chip Select |
| | `TFT_DC` | **GPIO 2** | Data / Command |
| | `TFT_SCK` | **GPIO 14** | HSPI Clock |
| | `TFT_MOSI` | **GPIO 13** | HSPI Data Out |
| | `TFT_MISO` | **GPIO 12** | HSPI Data In |
| | `TFT_BL` | **GPIO 21** | Backlight PWM (`HIGH` = ON) |
| **Touchscreen (`XPT2046`)** | `TOUCH_CS` | **GPIO 33** | Touch Chip Select |
| | `TOUCH_CLK` | **GPIO 25** | **CONFLICT GUARD:** Never enable DAC1 (`GPIO 25`) for audio! |
| | `TOUCH_MOSI` | **GPIO 32** | Touch Data In |
| | `TOUCH_MISO` | **GPIO 39** | Touch Data Out (input-only pin) |
| | `TOUCH_IRQ` | **GPIO 36** | Touch Interrupt (input-only pin) |
| **MicroSD Card Slot** | `SD_CS` | **GPIO 5** | VSPI Chip Select |
| | `SD_SCK` | **GPIO 18** | VSPI Clock |
| | `SD_MOSI` | **GPIO 23** | VSPI Data Out |
| | `SD_MISO` | **GPIO 19** | VSPI Data In |
| **Onboard RGB LED** | `LED_R` | **GPIO 4** | Active-LOW (`LOW` = ON) |
| | `LED_G` | **GPIO 16** | Active-LOW (`LOW` = ON) |
| | `LED_B` | **GPIO 17** | Active-LOW (`LOW` = ON) |
| **Light Sensor (LDR)** | `LDR_ADC` | **GPIO 34** | Input-only ADC1 (optional auto-brightness) |
| **USB-UART Bridge (`P1`)** | `TXD0 / RXD0` | **GPIO 1 / 3** | Reserved for USB flashing & Serial Monitor |

### 4.2 External Expansion Connectors (`P4`, `CN1`, `P3`)

```text
  P4 (2-Pin 1.25mm JST — Speaker Output, Differential BTL)
  +---------------------------------------------------------+
  | Pin 1: VO1 (Amp Out A) ----> Speaker (+) [or (-)]       |
  | Pin 2: VO2 (Amp Out B) ----> Speaker (-) [or (+)]       |
  | * Neither pin is GND! Polarity swap is safe on 1 spk.   |
  +---------------------------------------------------------+

  CN1 (4-Pin 1.25mm JST — Free GPIO / I2C Expansion)
  +---------------------------+
  | Pin 1: 3V3                |
  | Pin 2: GPIO 27            | (Free digital I/O)
  | Pin 3: GPIO 22            | (Free digital I/O — shared with P3!)
  | Pin 4: GND                |
  +---------------------------+

  P3 (4-Pin 1.25mm JST — Extended IO)
  +---------------------------+
  | Pin 1: GND                |
  | Pin 2: GPIO 35            | (Input-only, ADC1, no internal pull-up)
  | Pin 3: GPIO 22            | (Same pin as CN1 Pin 3)
  | Pin 4: GPIO 21            | (CAUTION: Wired to TFT Backlight!)
  +---------------------------+
```

### 4.3 Reference `config/pins_cyd.h`

```cpp
#pragma once

// ============================================================================
// Centralized Pin Map — CYD (ESP32-2432S028R) QMS Prototype Node
// ============================================================================

// Onboard Audio Amplifier (DAC Channel 2 ONLY — NEVER enable DAC1 / GPIO 25!)
constexpr int PIN_AUDIO_DAC    = 26;

// ILI9341 / ST7789 TFT Display (HSPI)
constexpr int PIN_TFT_CS       = 15;
constexpr int PIN_TFT_DC       = 2;
constexpr int PIN_TFT_SCK      = 14;
constexpr int PIN_TFT_MOSI     = 13;
constexpr int PIN_TFT_MISO     = 12;
constexpr int PIN_TFT_BL       = 21;

// XPT2046 Resistive Touch (Separate SPI)
constexpr int PIN_TOUCH_CS     = 33;
constexpr int PIN_TOUCH_CLK    = 25;
constexpr int PIN_TOUCH_MOSI   = 32;
constexpr int PIN_TOUCH_MISO   = 39;
constexpr int PIN_TOUCH_IRQ    = 36;

// MicroSD Card Slot (VSPI)
constexpr int PIN_SD_CS        = 5;
constexpr int PIN_SD_SCK       = 18;
constexpr int PIN_SD_MOSI      = 23;
constexpr int PIN_SD_MISO      = 19;

// Onboard RGB Status LED (Active-LOW)
constexpr int PIN_LED_RED      = 4;
constexpr int PIN_LED_GREEN    = 16;
constexpr int PIN_LED_BLUE     = 17;

// Free Expansion Pins
constexpr int PIN_EXT_GPIO27   = 27; // CN1
constexpr int PIN_EXT_GPIO22   = 22; // CN1 & P3
constexpr int PIN_EXT_GPIO35   = 35; // P3 (Input-only)
```

---

## 5. Audio Engineering Rules for CYD (`GPIO 26` DAC)

Because the CYD uses an **8-bit internal DAC (`GPIO 26`)** feeding a high-gain analog Class-AB amplifier (`SC8002B`/`FM8002E`) instead of a 16-bit I2S `MAX98357A`:

1. **Mono DAC2 Only (`GPIO 26`):** Configure the ESP32 I2S-to-DAC output strictly for `DAC_CHANNEL_2` / `I2S_DAC_CHANNEL_LEFT_EN` (`GPIO 26`) so **`GPIO 25` (Touch CLK) is never disturbed**.
2. **Software Gain / Anti-Clipping:** The onboard `SC8002B` has high fixed hardware gain and will clip/distort full-amplitude voice waveforms. In firmware, apply a **software volume scalar (start at 35%–50%)** before writing 8-bit unsigned DAC samples (`0..255`, DC midpoint `128`).
3. **Mute / Idle Pop Prevention:** When no announcement is playing, hold the DAC cleanly at its quiet idle state (or stop I2S DAC output cleanly after fading to midpoint `128`) to minimize idle speaker hiss/clicks.
4. **Audio File Format on MicroSD:** Store server-downloaded announcements on the MicroSD card as **Mono, 16-bit (or 8-bit) PCM WAV at 16 kHz or 22.05 kHz**. Firmware converts signed 16-bit PCM samples on the fly in a small streaming buffer (never loading full WAV files into RAM).
5. **No `MAX98357A` on Standard CYD Headers:** Because `CN1` and `P3` only expose **two** free output-capable pins (`GPIO 27`, `GPIO 22`), a 3-wire I2S amplifier (`BCLK + LRC + DIN`) cannot be attached without repurposing an onboard peripheral pin. Use `P4` directly for the prototype.

---

## 6. Power & 4MB Dual-OTA Flash Design

### 6.1 Power Budget (USB-Powered Prototype)

| Load | Typical Draw | Peak Draw | Notes |
|---|---|---|---|
| ESP32-WROOM-32 + Wi-Fi TX | ~80–120 mA | ~350–450 mA | Wi-Fi TX bursts |
| 2.8" TFT + Backlight (`100%`) | ~70–100 mA | ~120 mA | PWM dimming on `GPIO 21` reduces draw |
| MicroSD Read/Write | ~20–40 mA | ~80 mA | During audio download/playback |
| `SC8002B` + `8Ω 1W` Speaker | ~100–200 mA | ~350–500 mA | Higher with `4Ω` speaker |
| **Total Prototype Draw** | **~300–450 mA** | **~1.0–1.15 A** | Use a **5V / 1.5A–2A** adapter/port |

*Note:* Weak PC USB ports (`500 mA` limit) may brown out when Wi-Fi transmits and the speaker plays simultaneously. Use a powered USB hub or a dedicated **5V / 2A** wall adapter for stability testing.

### 6.2 Dual-OTA Partition Layout (`4MB` Flash)
Classic CYD boards carry **4MB Flash** with no PSRAM. To satisfy the **dual-OTA + rollback** requirements in [context](file:///d:/QMS/context#L960-L1026) without running out of space:

- Use Arduino's **`min_spiffs.csv`** (or a custom dual-OTA partition table):
  - `nvs`: `20 KB` (Wi-Fi credentials, device ID, API token, counter config)
  - `otadata`: `8 KB` (OTA active slot & rollback state)
  - `app0`: `~1.9 MB` (OTA Slot 0)
  - `app1`: `~1.9 MB` (OTA Slot 1)
  - `spiffs` (optional small config): `~192 KB`
- **Store all audio files on the MicroSD card (`/audio/*.wav`)**, not in internal SPIFFS/LittleFS. This keeps application firmware comfortably inside the `1.9 MB` OTA slot even with `TFT_eSPI`, `WiFiClientSecure` (HTTPS), `ArduinoOTA`, and audio streaming.

---

## 7. CYD Prototype Bring-Up Checklist (Before Writing Full App Firmware)

Run these quick bench checks in order during Phase 5 hardware bring-up:

1. **Identify Exact Board Variant:** Inspect the back PCB silkscreen (`ESP32-2432S028R`, single Micro-USB vs dual USB-C + Micro-USB) and verify actual flash size (`4MB`) via `esptool.py flash_id`.
2. **Display Smoke Test (`HSPI`):** Confirm `ILI9341` vs `ST7789` driver initialization and backlight PWM on `GPIO 21`.
3. **Touch Isolation Test:** Confirm `XPT2046` reads coordinates cleanly on `CS=33, CLK=25, MOSI=32, MISO=39, IRQ=36`.
4. **MicroSD Mount Test (`VSPI`):** Mount FAT32 microSD on `CS=5, SCK=18, MOSI=23, MISO=19` and verify read/write speed.
5. **Speaker Audio + Touch Coexistence Test:** Play a 16 kHz mono WAV file from MicroSD through **`GPIO 26` (`DAC2` only)** at 40% software volume, verify clean speech on the `P4` speaker without clipping, and confirm **touchscreen input still works** during/after playback (`GPIO 25` untouched).
6. **RGB Status LED Test:** Toggle `GPIO 4 / 16 / 17` (active-LOW) for quick visual states (e.g., Blue = connecting Wi-Fi, Green = online, Red = API/audio error).
