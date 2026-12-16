#include "serial_provision.h"
#include "device_manager.h"
#include "../security/auth_manager.h"
#include "../display/cyd_display.h"
#include "../audio/dac_audio.h"
#include "../network/isolated_ap.h"

void SerialProvision::begin(
    DeviceSettings* settings,
    DeviceManager* devMgr,
    AuthManager* authMgr,
    CydDisplay* display,
    DacAudio* audio,
    IsolatedAp* ap
) {
    settings_ = settings;
    devMgr_   = devMgr;
    authMgr_  = authMgr;
    display_  = display;
    audio_    = audio;
    ap_       = ap;
}

void SerialProvision::poll() {
    while (Serial.available() > 0) {
        char c = static_cast<char>(Serial.read());
        if (c == '\r') continue;
        if (c == '\n') {
            String cmd = lineBuf_;
            lineBuf_ = "";
            cmd.trim();
            if (!cmd.isEmpty()) {
                handleLine(cmd);
            }
        } else if (lineBuf_.length() < 160) {
            lineBuf_ += c;
        }
    }
}

void SerialProvision::printStatus() {
    Serial.println(F("--- QMS CYD NODE STATUS ---"));
    Serial.printf("Model      : %s v%s\n", DEVICE_MODEL, FW_VERSION_STR);
    Serial.printf("Device ID  : %s\n", settings_->deviceId.c_str());
    Serial.printf("SoftAP     : %s (192.168.147.1 Ch %u)\n", settings_->apSsid.c_str(), settings_->apChannel);
    Serial.printf("MAC Lock   : %s (%s)\n",
                  settings_->macAllowlistEnabled ? "ENABLED" : "OPEN",
                  DeviceManager::formatMac(settings_->allowedMac).c_str());
    Serial.printf("Client STA : %s\n", ap_->isClientConnected() ? ap_->getConnectedMac().c_str() : "none");
    Serial.printf("Token      : %s\n", display_->getCurrentToken().c_str());
    Serial.printf("Counter    : %u (%s)\n", settings_->counterNumber, settings_->counterLabel.c_str());
    Serial.printf("Vol / Bri  : %u%% / %u%%\n", settings_->volumePct, settings_->brightnessPct);
    Serial.printf("Free Heap  : %u bytes\n", ESP.getFreeHeap());
    Serial.println(F("---------------------------"));
}

void SerialProvision::handleLine(const String& line) {
    int sp = line.indexOf(' ');
    String cmd = (sp < 0) ? line : line.substring(0, sp);
    String arg = (sp < 0) ? "" : line.substring(sp + 1);
    cmd.toUpperCase();
    arg.trim();

    if (cmd == "HELP") {
        Serial.println(F("Commands: STATUS | SET_MAC AA:BB:CC:DD:EE:FF | CLEAR_MAC | SET_PIN <pin> | SET_AP <ssid> <pass> | SET_VOL <0-100> | INVERT <0|1> | CHIME | REBOOT"));
    } else if (cmd == "INVERT") {
        bool inv = (arg.toInt() != 0);
        display_->setInverted(inv);
        Serial.printf("[PROV] Display inversion set to %d\n", inv ? 1 : 0);
    } else if (cmd == "STATUS") {
        printStatus();
    } else if (cmd == "SET_MAC") {
        uint8_t mac[6];
        if (DeviceManager::parseMac(arg, mac)) {
            memcpy(settings_->allowedMac, mac, 6);
            settings_->macAllowlistEnabled = true;
            ap_->setPairingOpen(false);
            devMgr_->saveSettings(*settings_);
            Serial.printf("[PROV] Allowed MAC locked to %s\n", DeviceManager::formatMac(mac).c_str());
        } else {
            Serial.println(F("[PROV] Invalid MAC format. Use AA:BB:CC:DD:EE:FF"));
        }
    } else if (cmd == "CLEAR_MAC") {
        settings_->macAllowlistEnabled = false;
        memset(settings_->allowedMac, 0, sizeof(settings_->allowedMac));
        devMgr_->saveSettings(*settings_);
        Serial.println(F("[PROV] MAC allowlist cleared (open pairing)."));
    } else if (cmd == "SET_PIN") {
        if (authMgr_->setPin(arg)) {
            Serial.println(F("[PROV] PIN salt+secret updated in NVS."));
        } else {
            Serial.println(F("[PROV] Invalid PIN (must be 4..64 chars)."));
        }
    } else if (cmd == "SET_AP") {
        int sp2 = arg.indexOf(' ');
        if (sp2 <= 0) {
            Serial.println(F("[PROV] Usage: SET_AP <ssid> <passphrase_16plus_chars>"));
            return;
        }
        String ssid = arg.substring(0, sp2);
        String pass = arg.substring(sp2 + 1);
        ssid.trim();
        pass.trim();
        if (ssid.isEmpty() || pass.length() < 8) {
            Serial.println(F("[PROV] Invalid SSID or passphrase (<8 chars)."));
            return;
        }
        settings_->apSsid = ssid;
        settings_->apPass = pass;
        devMgr_->saveSettings(*settings_);
        Serial.println(F("[PROV] SoftAP credentials saved. Rebooting..."));
        delay(250);
        ESP.restart();
    } else if (cmd == "SET_VOL") {
        int vol = constrain(arg.toInt(), 0, 100);
        settings_->volumePct = static_cast<uint8_t>(vol);
        audio_->setVolume(settings_->volumePct);
        devMgr_->saveSettings(*settings_);
        Serial.printf("[PROV] Volume set to %d%%\n", vol);
    } else if (cmd == "CHIME") {
        audio_->playChime();
        Serial.println(F("[PROV] Playing chime."));
    } else if (cmd == "REBOOT") {
        Serial.println(F("[PROV] Rebooting..."));
        delay(200);
        ESP.restart();
    } else {
        Serial.println(F("[PROV] Unknown command. Type HELP."));
    }
}
