#pragma once

// ============================================================================
// Centralized Pin Map — CYD (ESP32-2432S028R) 4MB Prototype Node
// ============================================================================

// Onboard SC8002B / FM8002E Speaker Amplifier
// CRITICAL: Use DAC Channel 2 (GPIO 26) ONLY. Never enable GPIO 25 (Touch CLK)!
constexpr int PIN_AUDIO_DAC    = 26;

// ILI9341 / ST7789 TFT Display (HSPI — also configured in platformio.ini)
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

// Built-in MicroSD Card Slot (VSPI)
constexpr int PIN_SD_CS        = 5;
constexpr int PIN_SD_SCK       = 18;
constexpr int PIN_SD_MOSI      = 23;
constexpr int PIN_SD_MISO      = 19;

// Onboard RGB Status LED (Active-LOW: LOW = ON, HIGH = OFF)
constexpr int PIN_LED_RED      = 4;
constexpr int PIN_LED_GREEN    = 16;
constexpr int PIN_LED_BLUE     = 17;

// Boot / Setup Portal Trigger Button (Active-LOW)
constexpr int PIN_BOOT_BTN     = 0;

// Free Expansion Pins (CN1 / P3)
constexpr int PIN_EXT_GPIO27   = 27;
constexpr int PIN_EXT_GPIO22   = 22;
constexpr int PIN_EXT_GPIO35   = 35; // Input-only
