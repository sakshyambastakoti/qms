#pragma once
#include <Arduino.h>
#include <WiFi.h>
#include "../config/device_config.h"

class IsolatedAp {
public:
    void begin(DeviceSettings* settings);
    bool isClientConnected() const { return clientConnected_; }
    String getConnectedMac() const;
    String getApIp() const { return "192.168.147.1"; }

    // Temporarily open MAC allowlist for pairing, or lock to currently connected client
    void setPairingOpen(bool open) { pairingOpen_ = open; }
    bool isPairingOpen() const { return pairingOpen_; }

private:
    static void onWifiEvent(WiFiEvent_t event, WiFiEventInfo_t info);
    void handleStaConnected(const wifi_event_ap_staconnected_t& info);
    void handleStaDisconnected(const wifi_event_ap_stadisconnected_t& info);

    static IsolatedAp* instance_;
    DeviceSettings* settings_ = nullptr;
    volatile bool clientConnected_ = false;
    volatile bool pairingOpen_     = false;
    uint8_t connectedMac_[6]       = {0};
};

extern IsolatedAp isolatedAp;
