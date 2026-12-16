#include "device_manager.h"
#include "../config/pins.h"
#include <Preferences.h>
#include <esp_task_wdt.h>

namespace {
Preferences prefs;
constexpr const char* NVS_NS = "qms_cfg";
constexpr uint32_t BOOT_BTN_HOLD_PAIR_MS = 3000;
uint32_t btnPressStartMs = 0;
bool btnHoldTriggered = false;
} // namespace

void DeviceManager::begin() {
    pinMode(PIN_LED_RED, OUTPUT);
    pinMode(PIN_LED_GREEN, OUTPUT);
    pinMode(PIN_LED_BLUE, OUTPUT);
    setLed(LedColor::Off);

    pinMode(PIN_BOOT_BTN, INPUT_PULLUP);
}

String DeviceManager::getChipDeviceId() {
    uint64_t mac = ESP.getEfuseMac();
    char buf[20];
    snprintf(buf, sizeof(buf), "cyd-%04X%04X",
             static_cast<uint16_t>((mac >> 16) & 0xFFFF),
             static_cast<uint16_t>(mac & 0xFFFF));
    return String(buf);
}

String DeviceManager::formatMac(const uint8_t* mac6) {
    char buf[18];
    snprintf(buf, sizeof(buf), "%02X:%02X:%02X:%02X:%02X:%02X",
             mac6[0], mac6[1], mac6[2], mac6[3], mac6[4], mac6[5]);
    return String(buf);
}

bool DeviceManager::parseMac(const String& str, uint8_t* outMac6) {
    unsigned int b[6] = {0};
    if (sscanf(str.c_str(), "%2x:%2x:%2x:%2x:%2x:%2x",
               &b[0], &b[1], &b[2], &b[3], &b[4], &b[5]) != 6) {
        if (sscanf(str.c_str(), "%2x-%2x-%2x-%2x-%2x-%2x",
                   &b[0], &b[1], &b[2], &b[3], &b[4], &b[5]) != 6) {
            return false;
        }
    }
    for (int i = 0; i < 6; ++i) {
        outMac6[i] = static_cast<uint8_t>(b[i]);
    }
    return true;
}

void DeviceManager::loadSettings(DeviceSettings& s) {
    prefs.begin(NVS_NS, true);
    s.apSsid              = prefs.getString("ap_ssid", DEFAULT_AP_SSID);
    s.apPass              = prefs.getString("ap_pass", DEFAULT_AP_PASS);
    s.apChannel           = prefs.getUChar("ap_ch", DEFAULT_AP_CHANNEL);
    s.macAllowlistEnabled = prefs.getBool("mac_en", false);
    if (prefs.getBytesLength("allow_mac") == 6) {
        prefs.getBytes("allow_mac", s.allowedMac, 6);
    } else {
        memset(s.allowedMac, 0, sizeof(s.allowedMac));
    }
    s.deviceId      = prefs.getString("dev_id", getChipDeviceId());
    s.counterLabel  = prefs.getString("ctr", "COUNTER 01");
    s.counterNumber = prefs.getUChar("ctr_no", 1);
    s.volumePct     = prefs.getUChar("vol", 40);
    s.brightnessPct = prefs.getUChar("bri", 100);
    s.otaEnabled    = prefs.getBool("ota", true);
    prefs.end();

    if (s.apSsid.isEmpty()) s.apSsid = DEFAULT_AP_SSID;
    if (s.apPass.length() < 8) s.apPass = DEFAULT_AP_PASS;
    if (s.apChannel < 1 || s.apChannel > 13) s.apChannel = DEFAULT_AP_CHANNEL;
    if (s.counterNumber == 0) s.counterNumber = 1;
    if (s.volumePct > 100) s.volumePct = 40;
    if (s.brightnessPct < 10 || s.brightnessPct > 100) s.brightnessPct = 100;
}

bool DeviceManager::saveSettings(const DeviceSettings& s) {
    if (!prefs.begin(NVS_NS, false)) {
        return false;
    }
    prefs.putString("ap_ssid", s.apSsid);
    prefs.putString("ap_pass", s.apPass);
    prefs.putUChar("ap_ch", (s.apChannel >= 1 && s.apChannel <= 13) ? s.apChannel : DEFAULT_AP_CHANNEL);
    prefs.putBool("mac_en", s.macAllowlistEnabled);
    prefs.putBytes("allow_mac", s.allowedMac, 6);
    prefs.putString("dev_id", s.deviceId);
    prefs.putString("ctr", s.counterLabel);
    prefs.putUChar("ctr_no", s.counterNumber == 0 ? 1 : s.counterNumber);
    prefs.putUChar("vol", s.volumePct > 100 ? 100 : s.volumePct);
    prefs.putUChar("bri", constrain(s.brightnessPct, 10, 100));
    prefs.putBool("ota", s.otaEnabled);
    prefs.end();
    return true;
}

void DeviceManager::setLed(LedColor color) {
    // CYD RGB LED is active-LOW (LOW = ON, HIGH = OFF)
    bool r = false, g = false, b = false;
    switch (color) {
        case LedColor::Red:    r = true; break;
        case LedColor::Green:  g = true; break;
        case LedColor::Blue:   b = true; break;
        case LedColor::Yellow: r = true; g = true; break;
        case LedColor::Cyan:   g = true; b = true; break;
        case LedColor::Off:    break;
    }
    digitalWrite(PIN_LED_RED, r ? LOW : HIGH);
    digitalWrite(PIN_LED_GREEN, g ? LOW : HIGH);
    digitalWrite(PIN_LED_BLUE, b ? LOW : HIGH);
}

void DeviceManager::initWatchdog() {
    esp_task_wdt_init(WDT_TIMEOUT_SEC, true);
    esp_task_wdt_add(nullptr);
}

void DeviceManager::registerCurrentTaskToWatchdog() {
    esp_task_wdt_add(nullptr);
}

void DeviceManager::feedWatchdog() {
    esp_task_wdt_reset();
}

bool DeviceManager::checkPairingButtonHold() {
    if (digitalRead(PIN_BOOT_BTN) == LOW) {
        if (btnPressStartMs == 0) {
            btnPressStartMs = millis();
            btnHoldTriggered = false;
        } else if (!btnHoldTriggered && (millis() - btnPressStartMs >= BOOT_BTN_HOLD_PAIR_MS)) {
            btnHoldTriggered = true;
            return true;
        }
    } else {
        btnPressStartMs = 0;
        btnHoldTriggered = false;
    }
    return false;
}
