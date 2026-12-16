# 1 "C:\\Users\\ACER\\AppData\\Local\\Temp\\tmps3o0fz3j"
#include <Arduino.h>
# 1 "E:/Downloads/qms/firmware/queue_controller/queue_controller.ino"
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




DeviceSettings settings;
DeviceManager devMgr;
AuthManager authMgr;
CydDisplay display;
SdCache sdCache;
DacAudio audio;
IsolatedAp isolatedAp;
EspApiServer apiServer;
SerialProvision serialProv;
OtaManager otaMgr;




uint32_t lastStateSyncMs = 0;
bool bootScreenActive = true;
uint32_t bootScreenUntilMs = 0;
static void renderBootInfo();
void setup();
void loop();
#line 38 "E:/Downloads/qms/firmware/queue_controller/queue_controller.ino"
static void renderBootInfo() {
    BootDisplayInfo info;
    info.model = DEVICE_MODEL;
    info.fwVersion = FW_VERSION_STR;
    info.apSsid = settings.apSsid;
    info.apIp = "192.168.147.1";
    info.apChannel = settings.apChannel;
    info.counterLabel = settings.counterLabel;
    info.counterNumber = settings.counterNumber;
    info.macLocked = settings.macAllowlistEnabled && !isolatedAp.isPairingOpen();
    info.allowedMac = DeviceManager::formatMac(settings.allowedMac);
    info.clientConnected = isolatedAp.isClientConnected();
    info.clientMac = isolatedAp.getConnectedMac();
    info.sdReady = sdCache.isReady();
    info.volumePct = settings.volumePct;
    info.brightnessPct = settings.brightnessPct;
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


    display.begin(settings.brightnessPct);
    display.setCounterNumber(settings.counterNumber);
    display.setCounterLabel(settings.counterLabel.c_str());

    bool sdOk = sdCache.begin();
    bool audioOk = audio.begin(settings.volumePct, &devMgr);
    Serial.printf("[INIT] SD=%s, Audio(GPIO26 DAC2, 32KB RingBuf)=%s\n",
                  sdOk ? "OK" : "NONE",
                  audioOk ? "OK" : "FAIL");


    isolatedAp.begin(&settings);


    if (!apiServer.begin(&settings, &devMgr, &authMgr, &audio, &display, &isolatedAp, &sdCache)) {
        Serial.println(F("[ERR] EspApiServer failed to start!"));
        devMgr.setLed(LedColor::Red);
    }

    serialProv.begin(&settings, &devMgr, &authMgr, &display, &audio, &isolatedAp);


    devMgr.initWatchdog();


    renderBootInfo();
    bootScreenActive = true;
    bootScreenUntilMs = millis() + 3000;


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
        bool macLocked = settings.macAllowlistEnabled && !isolatedAp.isPairingOpen();
        bool authLocked = authMgr.isLockedOut();
        bool audioBusy = audio.isBusy();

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