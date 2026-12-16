#pragma once
#include <Arduino.h>
#include <functional>
#include "../config/device_config.h"

class OtaManager {
public:
    using ProgressCb = std::function<void(uint8_t pct)>;
    using StartCb    = std::function<void()>;

    void begin(const DeviceSettings* settings, StartCb onStart, ProgressCb onProgress);
    void markFirmwareValid();
    void loop();

private:
    const DeviceSettings* settings_ = nullptr;
    StartCb    onStart_;
    ProgressCb onProgress_;
    bool       started_ = false;
};
