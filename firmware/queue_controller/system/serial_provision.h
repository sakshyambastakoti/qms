#pragma once
#include <Arduino.h>
#include "../config/device_config.h"

class DeviceManager;
class AuthManager;
class CydDisplay;
class DacAudio;
class IsolatedAp;

class SerialProvision {
public:
    void begin(
        DeviceSettings* settings,
        DeviceManager* devMgr,
        AuthManager* authMgr,
        CydDisplay* display,
        DacAudio* audio,
        IsolatedAp* ap
    );

    void poll();

private:
    void handleLine(const String& line);
    void printStatus();

    DeviceSettings* settings_ = nullptr;
    DeviceManager* devMgr_    = nullptr;
    AuthManager* authMgr_     = nullptr;
    CydDisplay* display_      = nullptr;
    DacAudio* audio_          = nullptr;
    IsolatedAp* ap_           = nullptr;
    String lineBuf_;
};
