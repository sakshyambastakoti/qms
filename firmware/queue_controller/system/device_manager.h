#pragma once
#include <Arduino.h>
#include "../config/device_config.h"

enum class LedColor {
    Off,
    Red,
    Green,
    Blue,
    Yellow,
    Cyan
};

class DeviceManager {
public:
    void begin();
    void loadSettings(DeviceSettings& s);
    bool saveSettings(const DeviceSettings& s);

    void setLed(LedColor color);

    void initWatchdog();
    void registerCurrentTaskToWatchdog();
    void feedWatchdog();

    // Physical BOOT button (GPIO 0) held 3s -> clear MAC lock / enter pairing window
    bool checkPairingButtonHold();

    static String getChipDeviceId();
    static String formatMac(const uint8_t* mac6);
    static bool parseMac(const String& str, uint8_t* outMac6);
};
