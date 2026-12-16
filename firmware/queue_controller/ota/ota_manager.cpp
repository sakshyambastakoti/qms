#include "ota_manager.h"
#include <WiFi.h>
#include <ArduinoOTA.h>
#include <esp_ota_ops.h>

namespace {
constexpr const char* LOCAL_OTA_PASSWORD = "qms-ota-change-me";
} // namespace

void OtaManager::begin(const DeviceSettings* settings, StartCb onStart, ProgressCb onProgress) {
    settings_   = settings;
    onStart_    = onStart;
    onProgress_ = onProgress;

    if (!settings_ || !settings_->otaEnabled || started_) return;

    ArduinoOTA.setHostname(settings_->deviceId.c_str());
    ArduinoOTA.setPassword(LOCAL_OTA_PASSWORD);

    ArduinoOTA.onStart([this]() {
        if (onStart_) onStart_();
    });
    ArduinoOTA.onProgress([this](unsigned int progress, unsigned int total) {
        if (onProgress_ && total > 0) {
            onProgress_(static_cast<uint8_t>((progress * 100U) / total));
        }
    });
    ArduinoOTA.onError([](ota_error_t error) {
        Serial.printf("[OTA] Local OTA error[%u]\n", static_cast<unsigned>(error));
    });

    ArduinoOTA.begin();
    started_ = true;
}

void OtaManager::markFirmwareValid() {
    esp_ota_mark_app_valid_cancel_rollback();
}

void OtaManager::loop() {
    if (started_) {
        ArduinoOTA.handle();
    }
}
