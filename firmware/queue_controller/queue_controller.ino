#include <Arduino.h>
#include <WiFi.h>
#include <esp_ota_ops.h>

#include "config/pins.h"
#include "config/device_config.h"
#include "system/device_manager.h"
#include "system/serial_provision.h"
#include "security/auth_manager.h"
#include "display/cyd_display.h"
#include "storage/sd_cache.h"
#include "audio/dac_audio.h"
#include "network/isolated_ap.h"
#include "network/esp_api_server.h"
#include "ota/ota_manager.h"

// ============================================================================
// Core Subsystems
// ============================================================================
DeviceSettings  settings;
DeviceManager   devMgr;
AuthManager     authMgr;
CydDisplay      display;
SdCache         sdCache;
DacAudio        audio;
IsolatedAp      isolatedAp;
EspApiServer    apiServer;
SerialProvision serialProv;
OtaManager      otaMgr;

// ============================================================================
// Runtime State (Zero flash writes during normal operation)
// ============================================================================
uint32_t lastStateSyncMs = 0;
bool     bootScreenActive = true;
uint32_t bootScreenUntilMs = 0;

static void renderBootInfo() {
    BootDisplayInfo info;
    info.model           = DEVICE_MODEL;
    info.fwVersion       = FW_VERSION_STR;
    info.apSsid          = settings.apSsid;
    info.apIp            = "192.168.147.1";
    info.apChannel       = settings.apChannel;
    info.counterLabel    = settings.counterLabel;
    info.counterNumber   = settings.counterNumber;
    info.macLocked       = settings.macAllowlistEnabled && !isolatedAp.isPairingOpen();
    info.allowedMac      = DeviceManager::formatMac(settings.allowedMac);
    info.clientConnected = isolatedAp.isClientConnected();
    info.clientMac       = isolatedAp.getConnectedMac();
    info.sdReady         = sdCache.isReady();
    info.volumePct       = settings.volumePct;
    info.brightnessPct   = settings.brightnessPct;
    display.showBootInfoScreen(info);
}

void setup() {
    Serial.begin(115200);
    delay(100);
    Serial.printf("\n[QMS-CYD] Booting %s v%s (Isolated SoftAP Production Mode)\n",
                  DEVICE_MODEL, FW_VERSION_STR);

    devMgr.begin();
    devMgr.setLed(LedColor::Blue);
    devMgr.loadSettings(settings);

    if (!authMgr.begin()) {
        Serial.println(F("[ERR] AuthManager init failed!"));
    }

    // Boot display cleanly to "---" (never a stale fake number like 000)
    display.begin(settings.brightnessPct);
    display.setCounterNumber(settings.counterNumber);
    display.setCounterLabel(settings.counterLabel.c_str());

    bool sdOk    = sdCache.begin();
    bool audioOk = audio.begin(settings.volumePct, &devMgr);
    Serial.printf("[INIT] SD=%s, Audio(GPIO26 DAC2, 32KB RingBuf)=%s\n",
                  sdOk ? "OK" : "NONE",
                  audioOk ? "OK" : "FAIL");

    // Start isolated SoftAP (192.168.147.1/24, Ch 11, Option 3 suppressed, MAC allowlist)
    isolatedAp.begin(&settings);

    // Start Core-0 HTTP + WebSocket API server
    if (!apiServer.begin(&settings, &devMgr, &authMgr, &audio, &display, &isolatedAp, &sdCache)) {
        Serial.println(F("[ERR] EspApiServer failed to start!"));
        devMgr.setLed(LedColor::Red);
    }

    serialProv.begin(&settings, &devMgr, &authMgr, &display, &audio, &isolatedAp);

    // Initialize 5-second hardware Task Watchdog Timer on main loop task
    devMgr.initWatchdog();

    // Show full connection/hardware boot info screen for 3 seconds before entering pitch-black bank display
    renderBootInfo();
    bootScreenActive  = true;
    bootScreenUntilMs = millis() + 3000;

    // Mark OTA boot slot valid so bootloader never rolls back healthy firmware
    otaMgr.begin(
        &settings,
        []() {
            audio.abortPcmStream();
            display.showOtaProgress("FIRMWARE UPDATE", 0);
        },
        [](uint8_t pct) {
            devMgr.feedWatchdog();
            display.showOtaProgress("FIRMWARE UPDATE", pct);
        }
    );
    otaMgr.markFirmwareValid();

    display.setNetworkState(
        settings.apSsid.c_str(),
        "192.168.147.1",
        isolatedAp.isClientConnected(),
        settings.macAllowlistEnabled && !isolatedAp.isPairingOpen(),
        authMgr.isLockedOut()
    );
    Serial.println(F("[QMS-CYD] Ready. Type HELP in Serial Monitor for provisioning commands."));
}

void loop() {
    devMgr.feedWatchdog();
    serialProv.poll();
    otaMgr.loop();

    // Physical BOOT (GPIO 0) held 3s opens MAC pairing window temporarily
    if (devMgr.checkPairingButtonHold()) {
        isolatedAp.setPairingOpen(true);
        Serial.println(F("[PAIR] BOOT held 3s: MAC pairing window opened until locked."));
    }

    uint32_t now = millis();
    if (bootScreenActive) {
        if (now >= bootScreenUntilMs || display.getCurrentToken() != "---") {
            bootScreenActive = false;
            display.forceRedraw();
        }
    }

    if (now - lastStateSyncMs >= 150) {
        lastStateSyncMs = now;
        bool cliConnected = isolatedAp.isClientConnected();
        bool macLocked    = settings.macAllowlistEnabled && !isolatedAp.isPairingOpen();
        bool authLocked   = authMgr.isLockedOut();
        bool audioBusy    = audio.isBusy();

        display.setAudioBusy(audioBusy);
        display.setNetworkState(
            settings.apSsid.c_str(),
            "192.168.147.1",
            cliConnected,
            macLocked,
            authLocked
        );

        if (authLocked) {
            devMgr.setLed(LedColor::Red);
        } else if (audioBusy) {
            devMgr.setLed(LedColor::Cyan);
        } else if (cliConnected) {
            devMgr.setLed(LedColor::Green);
        } else {
            devMgr.setLed(LedColor::Yellow);
        }
    }

    if (!bootScreenActive) {
        display.service();
    }
    delay(5);
}
