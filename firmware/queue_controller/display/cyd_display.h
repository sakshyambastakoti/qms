#pragma once
#include <Arduino.h>
#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>

// Hardware-abstracted token display API required by system architecture
void display_set_token(const char* text);

struct BootDisplayInfo {
    String model;
    String fwVersion;
    String apSsid;
    String apIp;
    uint8_t apChannel;
    String counterLabel;
    uint8_t counterNumber;
    bool macLocked;
    String allowedMac;
    bool clientConnected;
    String clientMac;
    bool sdReady;
    uint8_t volumePct;
    uint8_t brightnessPct;
};

class CydDisplay {
public:
    bool begin(uint8_t brightnessPct = 100);
    void setBrightness(uint8_t brightnessPct);

    // Thread-safe state setters (callable from Core 0 HTTP/WS handlers)
    void setToken(const char* text, bool flash = false);
    void setTokenWithCounter(const char* text, const char* counterNumText, bool flash = false);
    void setCounterNumber(uint8_t counterNum);
    void setCounterLabel(const char* counterLabel);
    void setNetworkState(const char* apSsid, const char* apIp, bool clientConnected, bool macLocked, bool authLocked);
    void setAudioBusy(bool busy);
    void setStatusText(const char* statusText);

    // Must be called from Core 1 display/main loop (non-blocking)
    void service();

    void showOtaProgress(const String& title, uint8_t pct);
    void showBootInfoScreen(const BootDisplayInfo& info);
    void forceRedraw();
    void setInverted(bool invert);

    String getCurrentToken() const;

private:
    struct HistoryEntry {
        String token;
        String counter;
    };

    void renderDashboard();

    SemaphoreHandle_t mutex_ = nullptr;
    bool dirty_              = true;
    bool uiInitialized_      = false;

    String token_            = "---";
    String counterNum_       = "01";
    String counterLabel_     = "COUNTER 01";
    String statusText_       = "READY";
    String apSsid_           = "TOK-DISPLAY-01";
    String apIp_             = "192.168.147.1";
    bool   clientConnected_  = false;
    bool   macLocked_        = false;
    bool   authLocked_       = false;
    bool   audioBusy_        = false;
    bool   flashActive_      = false;
    uint32_t flashUntilMs_   = 0;

    HistoryEntry history_[2];
};

extern CydDisplay display;
