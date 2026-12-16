#pragma once
#include <Arduino.h>
#include <esp_http_server.h>
#include "../config/device_config.h"

class AuthManager;
class DacAudio;
class CydDisplay;
class DeviceManager;
class IsolatedAp;
class SdCache;

class EspApiServer {
public:
    bool begin(
        DeviceSettings* settings,
        DeviceManager* devMgr,
        AuthManager* authMgr,
        DacAudio* audio,
        CydDisplay* display,
        IsolatedAp* ap,
        SdCache* sdCache
    );

    void stop();
    bool isRunning() const { return server_ != nullptr; }

private:
    static esp_err_t handleHealth(httpd_req_t* req);
    static esp_err_t handleChallenge(httpd_req_t* req);
    static esp_err_t handleAuth(httpd_req_t* req);
    static esp_err_t handleToken(httpd_req_t* req);
    static esp_err_t handleAudioClip(httpd_req_t* req);
    static esp_err_t handleConfig(httpd_req_t* req);
    static esp_err_t handleWsAudio(httpd_req_t* req);

    bool checkSessionHeader(httpd_req_t* req);
    static String getHeader(httpd_req_t* req, const char* name);
    static String getQueryParam(httpd_req_t* req, const char* key);
    static bool readSmallBody(httpd_req_t* req, String& out, size_t maxBytes = 2048);
    static esp_err_t sendJson(httpd_req_t* req, const char* status, const String& json, const char* extraHeaderName = nullptr, const char* extraHeaderVal = nullptr);

    static EspApiServer* self(httpd_req_t* req);

    httpd_handle_t server_   = nullptr;
    DeviceSettings* settings_ = nullptr;
    DeviceManager* devMgr_   = nullptr;
    AuthManager* authMgr_    = nullptr;
    DacAudio* audio_         = nullptr;
    CydDisplay* display_     = nullptr;
    IsolatedAp* ap_          = nullptr;
    SdCache* sdCache_        = nullptr;

    int wsAuthedFd_          = -1;
};

extern EspApiServer apiServer;
