#pragma once
#include <Arduino.h>

// ============================================================================
// Firmware Version & Hardware Target
// ============================================================================
constexpr uint8_t FW_VERSION_MAJOR = 2;
constexpr uint8_t FW_VERSION_MINOR = 0;
constexpr uint8_t FW_VERSION_PATCH = 0;
constexpr const char* FW_VERSION_STR = "2.0.0";
constexpr const char* DEVICE_MODEL   = "CYD-ESP32-2432S028R";

// ============================================================================
// Isolated SoftAP Network Defaults (192.168.147.0/24 — matches PC ESP-LINK)
// ============================================================================
constexpr const char* DEFAULT_AP_SSID     = "TOK-DISPLAY-01";
constexpr const char* DEFAULT_AP_PASS     = "QmsDisplay#2026!Secure"; // 22-char WPA2-PSK
constexpr uint8_t     DEFAULT_AP_CHANNEL  = 11;
constexpr uint8_t     DEFAULT_AP_MAX_CONN = 1;
constexpr const char* DEFAULT_PROVISION_PIN = "1234"; // Hashed with CSPRNG salt on first boot

// ============================================================================
// Security, Auth & Hardware Watchdog Timing
// ============================================================================
constexpr uint32_t NONCE_TTL_MS           = 15000; // 15-second single-use challenge nonce
constexpr uint32_t CHALLENGE_MIN_GAP_MS   = 150;   // Basic challenge rate-limit
constexpr uint8_t  AUTH_MAX_FAILS         = 5;     // 5 fails -> 60s lockout (6th attempt gets 429)
constexpr uint32_t AUTH_LOCKOUT_BASE_SEC  = 60;    // 60s -> 120s -> 240s -> 480s -> 600s
constexpr uint32_t AUTH_LOCKOUT_MAX_SEC   = 600;   // 10 minutes max lockout
constexpr uint32_t WDT_TIMEOUT_SEC        = 5;     // 5-second hardware Task Watchdog Timer
constexpr size_t   REQUEST_ID_CACHE_SIZE  = 16;    // RAM-only idempotent request_id ring

// ============================================================================
// Standardized Audio Pipeline (16 kHz, 16-bit signed LE mono PCM -> GPIO 26 DAC)
// ============================================================================
constexpr uint32_t AUDIO_SAMPLE_RATE      = 16000;
constexpr size_t   AUDIO_RINGBUF_BYTES    = 32768; // 32 KB FreeRTOS byte ring buffer (~1.02 s)
constexpr size_t   AUDIO_PREROLL_BYTES    = 5120;  // 160 ms jitter buffer (4 x 40 ms frames)
constexpr size_t   AUDIO_WS_FRAME_BYTES   = 1280;  // 40 ms frame (640 samples * 2 bytes)

// ============================================================================
// Runtime Provisioning Settings (Stored in NVS only during provisioning, NEVER
// written during normal token/audio operation — power-cut-proof design)
// ============================================================================
struct DeviceSettings {
    String  apSsid;
    String  apPass;
    uint8_t apChannel;
    uint8_t allowedMac[6];
    bool    macAllowlistEnabled;
    String  deviceId;
    String  counterLabel;
    uint8_t counterNumber;
    uint8_t volumePct;      // 0..100 (default 40% to prevent SC8002B clipping)
    uint8_t brightnessPct;  // 10..100 (100% DC recommended for cleanest audio)
    bool    otaEnabled;
};
