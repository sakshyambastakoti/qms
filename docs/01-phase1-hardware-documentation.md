# Phase 1: Hardware Connection, Circuit Mapping & Engineering Documentation
## Intelligent Multi-Counter Queue Management System (QMS)

**Phase:** Phase 1 — Requirements & Hardware Architecture  
**Reference Specification:** [context](file:///d:/QMS/context) (Sections 3, 8, 16, 17, 18)  
**Target Hardware Node:** ESP32-S3 Super Mini + TM1637 Display + MAX98357A I2S Amplifier + 3W Speaker  

---

## 1. Purpose & Phase 1 Scope

This document defines the hardware architecture, electrical interfaces, circuit mapping, GPIO allocation, power budget, and pre-power verification procedures for the Queue Management System (QMS) physical counter/display endpoint.

Per the project engineering methodology ([context](file:///d:/QMS/context#L705-L712)):
- The **PHP/MySQL backend** is the single source of truth for queue state.
- The **ESP32-S3 Super Mini** acts strictly as a hardware execution endpoint (displaying active token numbers and playing I2S voice announcements).
- No firmware or application code should be finalized until physical board pin availability, voltage levels, and flash/OTA capacity are verified against the exact hardware revision on hand.

---

## 2. System Hardware Block Diagram

```mermaid
flowchart LR
    PSU["Regulated 5V DC (>=2A) Supply"] -->|5V Rail + Bulk Cap| ESP["ESP32-S3 Super Mini"]
    PSU -->|5V Rail + 470uF/100nF| AMP["MAX98357A I2S Amplifier"]
    PSU -->|"3.3V (from ESP LDO) or 5V via Level Shifter"| DISP["TM1637 4-Digit 7-Segment LED"]

    SERVER["PHP REST API + MySQL Server"] <-->|"Wi-Fi (HTTP/HTTPS + OTA)"| ESP

    ESP -->|"GPIO 4 (CLK), GPIO 5 (DIO)"| DISP
    ESP -->|"GPIO 12 (BCLK), GPIO 13 (LRC/WS), GPIO 11 (DIN)"| AMP
    AMP -->|"OUT+ / OUT- (BTL Differential, NO GND!)"| SPK["3W Speaker (4 Ohm or 8 Ohm)"]
```

---

## 3. Bill of Materials (BOM) — Single Hardware Node

| Item | Component | Specification / Notes | Qty |
|---|---|---|---|
| 1 | Main Controller | **ESP32-S3 Super Mini** (verify exact Flash/PSRAM variant, e.g. 4MB/8MB/16MB, before OTA partitioning) | 1 |
| 2 | Token Display | **TM1637** 4-digit 7-segment LED module (0.36" or 0.56", common-anode driver IC) | 1 |
| 3 | Audio Amplifier | **MAX98357A** I2S Class-D mono digital amplifier breakout board | 1 |
| 4 | Speaker | **3W Speaker**, 4Ω or 8Ω (must match MAX98357A 5V supply capability; 4Ω delivers up to ~3W at 5V) | 1 |
| 5 | Power Supply | **5V DC / 2A (or higher)** regulated USB-C or DC power adapter | 1 |
| 6 | Decoupling Capacitor (Bulk) | **470µF – 1000µF** electrolytic capacitor (>=10V rating) across MAX98357A `VIN`–`GND` | 1 |
| 7 | Decoupling Capacitor (HF) | **100nF (0.1µF)** ceramic capacitor across MAX98357A `VIN`–`GND` and TM1637 `VCC`–`GND` | 2 |
| 8 | Logic Level Shifter *(Recommended if TM1637 runs at 5V)* | 2-channel or 4-channel bidirectional **3.3V ↔ 5V BSS138** level shifter module | 1 |
| 9 | Prototyping / Interconnect | Breadboard / perfboard, 22 AWG power wires (5V/GND/Speaker), Dupont jumper wires | 1 set |

---

## 4. GPIO Allocation & ESP32-S3 Compatibility Audit

### 4.1 Centralized Pin Mapping

All GPIO numbers must live solely in `config/pins.h` (never hardcoded across `.cpp` files).

| Peripheral | Module Pin | Signal Direction | ESP32-S3 GPIO | Function |
|---|---|---|---|---|
| **TM1637** | `CLK` | ESP32-S3 → TM1637 | **GPIO 4** | Synchronous clock (push-pull / open-drain) |
| **TM1637** | `DIO` | Bidirectional | **GPIO 5** | Serial data I/O |
| **MAX98357A** | `DIN` | ESP32-S3 → MAX98357A | **GPIO 11** | I2S Serial Data Out (`I2S_DOUT`) |
| **MAX98357A** | `BCLK` | ESP32-S3 → MAX98357A | **GPIO 12** | I2S Bit Clock (`I2S_BCLK`) |
| **MAX98357A** | `LRC` (or `WS`) | ESP32-S3 → MAX98357A | **GPIO 13** | I2S Word Select / Left-Right Clock (`I2S_LRC`) |
| **MAX98357A** | `GAIN` | Config strap | — | Leave floating (`9 dB` default) or tie to `GND`/`VIN` (see §5.3) |
| **MAX98357A** | `SD` | Shutdown / Channel | — | Leave floating on standard breakout or tie per §5.3 *(optional spare GPIO for mute)* |

### 4.2 ESP32-S3 Pin Safety & Conflict Verification

| Constraint Category | Reserved / Restricted Pins on ESP32-S3 | Status of Assigned GPIOs (`4, 5, 11, 12, 13`) |
|---|---|---|
| **Boot Strapping Pins** | `GPIO 0` (Boot), `GPIO 3` (JTAG select), `GPIO 45` (VDD_SPI), `GPIO 46` (Boot/ROM log) | **PASS** — None of `4, 5, 11, 12, 13` are strapping pins. |
| **Native USB Pins** | `GPIO 19` (USB D-), `GPIO 20` (USB D+) | **PASS** — USB CDC serial debugging remains completely free. |
| **Internal Flash / PSRAM** | `GPIO 26–32` (Quad SPI), `GPIO 33–37` (Octal SPI variants) | **PASS** — `4, 5, 11, 12, 13` never collide with internal SPI flash or PSRAM. |
| **UART0 Debug Console** | `GPIO 43` (TXD0), `GPIO 44` (RXD0) | **PASS** — Hardware UART remains available if needed. |
| **I2S Peripheral Matrix** | ESP32-S3 I2S0/I2S1 support full GPIO matrix routing | **PASS** — `GPIO 11, 12, 13` are valid output-capable GPIOs for I2S0. |

> [!WARNING]
> **Physical Board Pinout Verification Required:**  
> Multiple third-party "ESP32-S3 Super Mini" PCBs exist in the market (with varying pin orders and onboard RGB LEDs—commonly on `GPIO 48` or `GPIO 21`). Always verify the **exact silkscreen labels** on your physical PCB (`4, 5, 11, 12, 13` and `5V/VBUS`, `3V3`, `GND`) before wiring, and confirm actual flash size (`4MB`, `8MB`, or `16MB`) via `esptool.py flash_id` prior to designing the dual-OTA partition table.

### 4.3 Reference `config/pins.h` Layout

```cpp
#pragma once

// ============================================================================
// Centralized Hardware Pin Definitions — ESP32-S3 Super Mini QMS Node
// ============================================================================

// TM1637 4-Digit 7-Segment Display
constexpr int PIN_TM1637_CLK = 4;
constexpr int PIN_TM1637_DIO = 5;

// MAX98357A I2S Digital Audio Amplifier
constexpr int PIN_I2S_DOUT   = 11; // Connects to MAX98357A DIN
constexpr int PIN_I2S_BCLK   = 12; // Connects to MAX98357A BCLK
constexpr int PIN_I2S_LRC    = 13; // Connects to MAX98357A LRC / WS
```

---

## 5. Circuit Mapping & Wiring Diagram

### 5.1 ASCII Schematic & Interconnect Diagram

```text
                      +-----------------------------------+
                      |     Regulated 5V DC (>= 2A)       |
                      +-------+-------------------+-------+
                              | +5V               | GND
                              |                   |
        +---------------------+-------+           +--------------------+
        |                             |           |                    |
        |   [470uF-1000uF]===+        |           |                    |
        |   [   100nF    ]===+--------|-----------|---+                |
        |                             v           v   |                |
        |                   +-------------------------+--+             |
        |                   |  MAX98357A I2S Amplifier   |             |
        |                   |  VIN                   GND |             |
        |                   |                            |             |
        |   GPIO 11 ------->| DIN               OUT+ (*) |-------> (+) Speaker
        |   GPIO 12 ------->| BCLK              OUT- (*) |-------> (-) (3W, 4R/8R)
        |   GPIO 13 ------->| LRC                        |
        |                   |  GAIN (Float = 9dB)        |
        |                   |  SD   (Float = Enabled*)   |
        |                   +----------------------------+
        |
        v
  +-----------------------------+
  |   ESP32-S3 Super Mini       |
  |  5V / VBUS             GND  |--------------------+
  |  3V3                        |                    |
  |                             |                    |
  |  GPIO 4 (CLK) --------------|-------+            |
  |  GPIO 5 (DIO) --------------|---+   |            |
  +-----------------------------+   |   |            |
                                    |   |            |
  OPTION A (3.3V Direct — Simple):  |   |            |
    Connect TM1637 VCC -> ESP 3V3   |   |            |
                                    v   v            v
                                  +--------------------+
                                  |  TM1637 4-Digit    |
                                  |  DIO  CLK  VCC GND |
                                  +--------------------+

  (*) NEVER connect Speaker OUT+ or OUT- to GND, 5V, or any GPIO!
  (*) Verify MAX98357A breakout SD behavior on your exact module (see §5.3).
```

### 5.2 Point-to-Point Netlist

| Net Name | Source | Destination | Signal / Power Spec |
|---|---|---|---|
| `NET_5V` | External 5V PSU `+5V` | ESP32-S3 `5V/VBUS` pin + MAX98357A `VIN` | `5.0V DC` regulated (see USB warning in §6.2) |
| `NET_3V3` | ESP32-S3 `3V3` pin | TM1637 `VCC` *(if using Option A)* or Level Shifter `LV` | `3.3V DC` regulated |
| `NET_GND` | External 5V PSU `GND` | ESP32-S3 `GND` + MAX98357A `GND` + TM1637 `GND` | Common star ground reference (`0V`) |
| `NET_TM_CLK` | ESP32-S3 `GPIO 4` | TM1637 `CLK` *(direct at 3.3V, or via Level Shifter)* | `3.3V` logic clock |
| `NET_TM_DIO` | ESP32-S3 `GPIO 5` | TM1637 `DIO` *(direct at 3.3V, or via Level Shifter)* | `3.3V` bidirectional data |
| `NET_I2S_DIN` | ESP32-S3 `GPIO 11` | MAX98357A `DIN` | `3.3V` I2S serial audio data |
| `NET_I2S_BCLK` | ESP32-S3 `GPIO 12` | MAX98357A `BCLK` | `3.3V` I2S bit clock |
| `NET_I2S_LRC` | ESP32-S3 `GPIO 13` | MAX98357A `LRC` / `WS` | `3.3V` I2S word select clock |
| `NET_SPK_P` | MAX98357A `+` / `OUT+` | Speaker `+` terminal | Class-D PWM BTL differential |
| `NET_SPK_N` | MAX98357A `-` / `OUT-` | Speaker `-` terminal | Class-D PWM BTL differential |

### 5.3 Electrical Compatibility Notes (Critical)

#### A. TM1637 Voltage & Logic-Level Compatibility
Most TM1637 boards have onboard `10kΩ` pull-up resistors from `CLK` and `DIO` to `VCC`. Because **ESP32-S3 GPIOs are NOT 5V-tolerant** (absolute max `3.6V`), you must choose one of these two electrically safe configurations:

1. **Option A — Power TM1637 at `3.3V` (Recommended for Prototype):**
   - Connect TM1637 `VCC` to ESP32-S3 `3V3` (with a `100nF` decoupling cap at the TM1637).
   - Pull-ups sit at `3.3V`, making `GPIO 4` and `GPIO 5` 100% electrically safe with zero extra parts.
   - *Limitation:* Verify LED readability; red/green 7-segment modules run cleanly at 3.3V, whereas blue/white modules have higher forward voltage (`~3.0V–3.2V`) and may appear dim.
2. **Option B — Power TM1637 at `5V` with a Logic Level Shifter (Recommended for High Brightness):**
   - Power TM1637 `VCC` from the `5V` rail (takes load off the ESP32-S3 `3.3V` regulator).
   - Route `GPIO 4` (`CLK`) and `GPIO 5` (`DIO`) through a bidirectional **3.3V ↔ 5V BSS138 level shifter** (`LV` = `3.3V`, `HV` = `5V`, shared `GND`).
   - Do **not** tie TM1637 `VCC` to `5V` while wiring `CLK`/`DIO` directly to ESP32-S3 GPIOs.

#### B. MAX98357A `GAIN` and `SD` Pin Settings
- **`GAIN` Pin (Amplifier Gain):**
  - **Floating (Unconnected):** `9 dB` *(Recommended starting point — minimizes clipping with 5V supply and 3W speaker)*.
  - **Tied to `GND`:** `12 dB`.
  - **Tied to `VIN`:** `6 dB`.
- **`SD` (Shutdown / Channel Select):**
  - On standard Adafruit and common purple/blue MAX98357A breakouts, an onboard pull-up resistor puts the chip in active Left-channel (or `(L+R)/2` mixed) mode when `SD` is left floating.
  - Because QMS audio files are **mono PCM WAV**, configure the ESP32-S3 I2S driver to send identical mono samples on both channels (or mono mode matching `SD`). Verify with your exact breakout schematic whether floating `SD` selects Left channel (`>1.4V`) vs `(L+R)/2`.

#### C. Speaker Safety
- The MAX98357A uses a **Bridge-Tied Load (BTL)** Class-D output stage. Both `OUT+` and `OUT-` switch between `0V` and `VIN`.
- **Never** connect `OUT+` or `OUT-` to `GND`, `VCC`, or another amplifier channel; doing so creates a short circuit and damages the MAX98357A.

---

## 6. Power Budget & Distribution Architecture

### 6.1 Current Consumption Estimate

| Component | Operating Voltage | Typical Current | Peak Current | Supply Source |
|---|---|---|---|---|
| **ESP32-S3 Super Mini** | 3.3V (via onboard LDO from 5V) | ~80–120 mA | ~350–500 mA (Wi-Fi TX bursts) | `5V` rail → onboard LDO |
| **MAX98357A + 3W 4Ω Speaker** | 5.0V (`VIN`) | ~150–300 mA | ~800–1000 mA (loud speech peaks) | Direct from `5V` rail |
| **TM1637 4-Digit LED** | 3.3V or 5.0V | ~20–40 mA | ~80–120 mA (all segments `8.8.8.8.` max brightness) | `3V3` (Option A) or `5V` (Option B) |
| **Total System Peak** | **5.0V** | **~300–450 mA** | **~1.4 – 1.6 A** | **5V / 2A Regulated PSU** |

### 6.2 Key Power Engineering Rules
1. **Never power MAX98357A from the ESP32-S3 `3V3` pin:** The tiny LDO on the Super Mini cannot handle simultaneous Wi-Fi TX bursts and speaker audio peaks, causing brownout resets (`Brownout detector was triggered`) and Wi-Fi drops.
2. **Use local decoupling:** Place the `470µF–1000µF` electrolytic capacitor and `100nF` ceramic capacitor physically as close as possible to the MAX98357A `VIN` and `GND` pins.
3. **USB Flashing vs. External 5V Supply:** Do not simultaneously power the board via USB-C and an external 5V PSU connected to the `5V` header pin unless you have verified a blocking Schottky diode exists on the `VBUS` path of your specific ESP32-S3 Super Mini revision. During USB flashing/serial debugging, disconnect the external 5V wire or use a powered USB 2.0/3.0 hub/port capable of supplying transient current (with volume/gain kept low during bench tests).

---

## 7. Pre-Power-On Hardware Verification Checklist

Complete every check before applying power (per [context](file:///d:/QMS/context#L773) Rule 12):

- [ ] **Visual & Silkscreen Audit:** Confirm exact GPIO numbers `4, 5, 11, 12, 13` match the ESP32-S3 Super Mini PCB markings.
- [ ] **Continuity Test (Power OFF):** Measure resistance between `5V` and `GND`, and between `3V3` and `GND` using a multimeter. Confirm **no short circuit**.
- [ ] **Speaker Continuity Check:** Measure resistance across the disconnected speaker leads (`~4Ω` or `~8Ω`). Confirm neither speaker lead has continuity to `GND` or `VIN` once connected to `OUT+`/`OUT-`.
- [ ] **TM1637 Voltage Check:** Confirm TM1637 `VCC` is connected to `3V3` (Option A) OR connected to `5V` exclusively through a 3.3V↔5V level shifter (Option B).
- [ ] **Capacitor Polarity:** Verify the negative stripe (`-`) of the `470µF–1000µF` electrolytic capacitor goes to `GND`, and `+` goes to `5V` (`VIN`).
- [ ] **Dry Rail Check (Modules Disconnected):** Power the 5V supply alone first and measure `5.0V ± 0.25V`. Power the ESP32-S3 alone and verify `3.3V ± 0.15V` on the `3V3` pin.
- [ ] **Flash & Chip Inspection:** Connect ESP32-S3 via USB-C and record exact Flash size, PSRAM presence, and MAC address before moving to firmware bring-up.

---

## 8. Phase 1 Hardware Ambiguities to Confirm on Bench

Before freezing the schematic for multi-counter production or moving into Phase 5 (Firmware):
1. **ESP32-S3 Super Mini Flash Size:** Confirm whether your unit has `4MB` (`FH4R2`) or `8MB`/`16MB` flash so the dual-OTA partition table (`app0`, `app1`, `otadata`, `nvs`, optional `spiffs/littlefs`) fits cleanly.
2. **TM1637 Segment Color & Brightness at 3.3V:** Test your physical TM1637 unit at 3.3V; switch to Option B (5V + BSS138 level shifter) if readability at counter distance is insufficient.
3. **Speaker Impedance & Enclosure:** Confirm whether the 3W speaker is `4Ω` or `8Ω` and verify mechanical mounting to avoid acoustic rattle during Nepali/English voice announcements.
4. **MAX98357A Breakout Revision:** Confirm whether `SD` has an onboard pull-up resistor and which channel mode (`L`, `R`, or `(L+R)/2`) is active by default.
