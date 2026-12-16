#include "esp_api_server.h"
#include "../security/auth_manager.h"
#include "../audio/dac_audio.h"
#include "../display/cyd_display.h"
#include "../system/device_manager.h"
#include "../network/isolated_ap.h"
#include "../storage/sd_cache.h"
#include <ArduinoJson.h>

EspApiServer* EspApiServer::self(httpd_req_t* req) {
    return static_cast<EspApiServer*>(req->user_ctx);
}

bool EspApiServer::begin(
    DeviceSettings* settings,
    DeviceManager* devMgr,
    AuthManager* authMgr,
    DacAudio* audio,
    CydDisplay* display,
    IsolatedAp* ap,
    SdCache* sdCache
) {
    settings_ = settings;
    devMgr_   = devMgr;
    authMgr_  = authMgr;
    audio_    = audio;
    display_  = display;
    ap_       = ap;
    sdCache_  = sdCache;

    httpd_config_t cfg = HTTPD_DEFAULT_CONFIG();
    cfg.server_port      = 80;
    cfg.max_uri_handlers = 12;
    cfg.stack_size       = 8192;
    cfg.recv_wait_timeout = 5;
    cfg.send_wait_timeout = 5;
    cfg.lru_purge_enable  = true;
    cfg.core_id           = 0; // Pin HTTP/WS + lwIP handlers to Core 0

    if (httpd_start(&server_, &cfg) != ESP_OK) {
        server_ = nullptr;
        return false;
    }

    auto reg = [this](const char* uri, httpd_method_t method, esp_err_t (*handler)(httpd_req_t*), bool isWs = false) {
        httpd_uri_t u = {};
        u.uri          = uri;
        u.method       = method;
        u.handler      = handler;
        u.user_ctx     = this;
        u.is_websocket = isWs;
        httpd_register_uri_handler(server_, &u);
    };

    reg("/api/health",     HTTP_GET,  handleHealth);
    reg("/api/challenge",  HTTP_GET,  handleChallenge);
    reg("/api/auth",       HTTP_POST, handleAuth);
    reg("/api/token",      HTTP_POST, handleToken);
    reg("/api/audio/clip", HTTP_POST, handleAudioClip);
    reg("/api/config",     HTTP_POST, handleConfig);
    reg("/ws/audio",       HTTP_GET,  handleWsAudio, true);

    Serial.println("[HTTPD] Core-0 API & WS server listening on 192.168.147.1:80");
    return true;
}

void EspApiServer::stop() {
    if (server_) {
        httpd_stop(server_);
        server_ = nullptr;
    }
    wsAuthedFd_ = -1;
}

String EspApiServer::getHeader(httpd_req_t* req, const char* name) {
    size_t len = httpd_req_get_hdr_value_len(req, name);
    if (len == 0 || len > 256) return "";
    char buf[258];
    if (httpd_req_get_hdr_value_str(req, name, buf, len + 1) == ESP_OK) {
        return String(buf);
    }
    return "";
}

String EspApiServer::getQueryParam(httpd_req_t* req, const char* key) {
    size_t qlen = httpd_req_get_url_query_len(req);
    if (qlen == 0 || qlen > 256) return "";
    char qbuf[258];
    if (httpd_req_get_url_query_str(req, qbuf, qlen + 1) != ESP_OK) return "";
    char val[128];
    if (httpd_query_key_value(qbuf, key, val, sizeof(val)) == ESP_OK) {
        return String(val);
    }
    return "";
}

bool EspApiServer::readSmallBody(httpd_req_t* req, String& out, size_t maxBytes) {
    if (req->content_len <= 0 || static_cast<size_t>(req->content_len) > maxBytes) {
        return false;
    }
    out = "";
    out.reserve(req->content_len + 1);
    char buf[256];
    int remaining = req->content_len;
    while (remaining > 0) {
        int toRead = min(remaining, static_cast<int>(sizeof(buf) - 1));
        int r = httpd_req_recv(req, buf, toRead);
        if (r <= 0) {
            if (r == HTTPD_SOCK_ERR_TIMEOUT) continue;
            return false;
        }
        buf[r] = '\0';
        out += buf;
        remaining -= r;
    }
    return true;
}

esp_err_t EspApiServer::sendJson(
    httpd_req_t* req,
    const char* status,
    const String& json,
    const char* extraHeaderName,
    const char* extraHeaderVal
) {
    httpd_resp_set_status(req, status);
    httpd_resp_set_type(req, "application/json");
    httpd_resp_set_hdr(req, "Cache-Control", "no-store");
    if (extraHeaderName && extraHeaderVal) {
        httpd_resp_set_hdr(req, extraHeaderName, extraHeaderVal);
    }
    return httpd_resp_send(req, json.c_str(), json.length());
}

bool EspApiServer::checkSessionHeader(httpd_req_t* req) {
    String tok = getHeader(req, "X-Session-Token");
    return authMgr_ && authMgr_->validateSessionToken(tok);
}

esp_err_t EspApiServer::handleHealth(httpd_req_t* req) {
    EspApiServer* s = self(req);
    JsonDocument doc;
    doc["ok"]               = true;
    doc["token"]            = s->display_->getCurrentToken();
    doc["counter"]          = s->settings_->counterNumber;
    doc["counter_label"]    = s->settings_->counterLabel;
    doc["uptime_s"]         = static_cast<uint32_t>(millis() / 1000UL);
    doc["audio_busy"]       = s->audio_->isBusy();
    doc["ring_used"]        = static_cast<uint32_t>(s->audio_->ringBytesUsed());
    doc["client_connected"] = s->ap_->isClientConnected();
    doc["client_mac"]       = s->ap_->getConnectedMac();
    doc["mac_locked"]       = s->settings_->macAllowlistEnabled && !s->ap_->isPairingOpen();
    doc["auth_locked"]      = s->authMgr_->isLockedOut();
    doc["sd_ready"]         = s->sdCache_ && s->sdCache_->isReady();
    doc["free_heap"]        = ESP.getFreeHeap();
    doc["volume_pct"]       = s->settings_->volumePct;
    doc["brightness_pct"]   = s->settings_->brightnessPct;
    doc["fw_version"]       = FW_VERSION_STR;
    doc["model"]            = DEVICE_MODEL;

    String body;
    serializeJson(doc, body);
    return sendJson(req, "200 OK", body);
}

esp_err_t EspApiServer::handleChallenge(httpd_req_t* req) {
    EspApiServer* s = self(req);
    ChallengeResponse ch = s->authMgr_->issueChallenge();
    if (ch.rateLimited) {
        char retryBuf[16];
        snprintf(retryBuf, sizeof(retryBuf), "%lu", static_cast<unsigned long>(ch.retryAfterSec));
        JsonDocument doc;
        doc["ok"]            = false;
        doc["error"]         = "rate_limited";
        doc["retry_after_s"] = ch.retryAfterSec;
        String body;
        serializeJson(doc, body);
        return sendJson(req, "429 Too Many Requests", body, "Retry-After", retryBuf);
    }

    JsonDocument doc;
    doc["ok"]         = true;
    doc["nonce"]      = ch.nonceHex;
    doc["salt"]       = ch.saltHex;
    doc["expires_in"] = ch.expiresInSec;

    String body;
    serializeJson(doc, body);
    return sendJson(req, "200 OK", body);
}

esp_err_t EspApiServer::handleAuth(httpd_req_t* req) {
    EspApiServer* s = self(req);
    String raw;
    if (!readSmallBody(req, raw, 512)) {
        return sendJson(req, "400 Bad Request", "{\"ok\":false,\"error\":\"invalid_body\"}");
    }

    JsonDocument inDoc;
    if (deserializeJson(inDoc, raw) != DeserializationError::Ok) {
        return sendJson(req, "400 Bad Request", "{\"ok\":false,\"error\":\"invalid_json\"}");
    }

    String hmacHex = inDoc["hmac"] | "";
    AuthVerifyResult res = s->authMgr_->verifyAuth(hmacHex);

    if (res.httpStatus == 429) {
        char retryBuf[16];
        snprintf(retryBuf, sizeof(retryBuf), "%lu", static_cast<unsigned long>(res.retryAfterSec));
        JsonDocument outDoc;
        outDoc["ok"]            = false;
        outDoc["error"]         = res.error;
        outDoc["retry_after_s"] = res.retryAfterSec;
        String body;
        serializeJson(outDoc, body);
        return sendJson(req, "429 Too Many Requests", body, "Retry-After", retryBuf);
    }

    if (res.httpStatus != 200) {
        JsonDocument outDoc;
        outDoc["ok"]    = false;
        outDoc["error"] = res.error;
        if (res.retryAfterSec > 0) {
            outDoc["lockout_triggered_s"] = res.retryAfterSec;
        }
        String body;
        serializeJson(outDoc, body);
        return sendJson(req, "401 Unauthorized", body);
    }

    JsonDocument outDoc;
    outDoc["ok"]            = true;
    outDoc["session_token"] = res.sessionToken;
    String body;
    serializeJson(outDoc, body);
    return sendJson(req, "200 OK", body);
}

esp_err_t EspApiServer::handleToken(httpd_req_t* req) {
    EspApiServer* s = self(req);
    if (!s->checkSessionHeader(req)) {
        return sendJson(req, "401 Unauthorized", "{\"ok\":false,\"error\":\"unauthorized\"}");
    }

    String raw;
    if (!readSmallBody(req, raw, 1024)) {
        return sendJson(req, "400 Bad Request", "{\"ok\":false,\"error\":\"invalid_body\"}");
    }

    JsonDocument inDoc;
    if (deserializeJson(inDoc, raw) != DeserializationError::Ok) {
        return sendJson(req, "400 Bad Request", "{\"ok\":false,\"error\":\"invalid_json\"}");
    }

    String reqId = inDoc["request_id"] | "";
    String token = inDoc["token"] | "";
    if (reqId.isEmpty() || token.isEmpty()) {
        return sendJson(req, "400 Bad Request", "{\"ok\":false,\"error\":\"missing_request_id_or_token\"}");
    }

    bool dup = s->authMgr_->isDuplicateRequestId(reqId);
    if (!dup) {
        s->authMgr_->recordRequestId(reqId);
        String ctrStr;
        if (inDoc["counter"].is<const char*>()) {
            ctrStr = inDoc["counter"].as<const char*>();
            ctrStr.trim();
            if (!ctrStr.isEmpty()) {
                String label = ctrStr.startsWith("COUNTER") ? ctrStr : ("COUNTER " + ctrStr);
                s->display_->setCounterLabel(label.c_str());
            }
        }
        bool flash = inDoc["flash"] | true;
        if (ctrStr.isEmpty() && flash) {
            display_set_token(token.c_str());
        } else {
            s->display_->setTokenWithCounter(token.c_str(), ctrStr.isEmpty() ? nullptr : ctrStr.c_str(), flash);
        }
    }

    JsonDocument outDoc;
    outDoc["ok"]        = true;
    outDoc["duplicate"] = dup;
    outDoc["token"]     = s->display_->getCurrentToken();
    String body;
    serializeJson(outDoc, body);
    return sendJson(req, "200 OK", body);
}

esp_err_t EspApiServer::handleAudioClip(httpd_req_t* req) {
    EspApiServer* s = self(req);
    if (!s->checkSessionHeader(req)) {
        return sendJson(req, "401 Unauthorized", "{\"ok\":false,\"error\":\"unauthorized\"}");
    }

    String reqId = getHeader(req, "X-Request-Id");
    if (!reqId.isEmpty()) {
        if (s->authMgr_->isDuplicateRequestId(reqId)) {
            return sendJson(req, "200 OK", "{\"ok\":true,\"duplicate\":true}");
        }
        s->authMgr_->recordRequestId(reqId);
    }

    if (req->content_len <= 0) {
        return sendJson(req, "400 Bad Request", "{\"ok\":false,\"error\":\"empty_audio\"}");
    }

    if (!s->audio_->beginPcmStream(false)) {
        return sendJson(req, "503 Service Unavailable", "{\"ok\":false,\"error\":\"audio_unavailable\"}");
    }

    uint8_t buf[1024];
    int remaining = req->content_len;
    size_t totalRx = 0;

    while (remaining > 0) {
        int toRead = min(remaining, static_cast<int>(sizeof(buf)));
        int r = httpd_req_recv(req, reinterpret_cast<char*>(buf), toRead);
        if (r == HTTPD_SOCK_ERR_TIMEOUT) {
            continue;
        }
        if (r <= 0) {
            s->audio_->abortPcmStream();
            return sendJson(req, "400 Bad Request", "{\"ok\":false,\"error\":\"stream_interrupted\"}");
        }
        size_t pushed = s->audio_->writePcmStream(buf, static_cast<size_t>(r), 1500);
        if (pushed < static_cast<size_t>(r)) {
            s->audio_->abortPcmStream();
            return sendJson(req, "503 Service Unavailable", "{\"ok\":false,\"error\":\"audio_buffer_timeout\"}");
        }
        totalRx   += pushed;
        remaining -= r;
    }

    s->audio_->endPcmStream();

    JsonDocument outDoc;
    outDoc["ok"]             = true;
    outDoc["duplicate"]      = false;
    outDoc["bytes_received"] = static_cast<uint32_t>(totalRx);
    String body;
    serializeJson(outDoc, body);
    return sendJson(req, "200 OK", body);
}

esp_err_t EspApiServer::handleConfig(httpd_req_t* req) {
    EspApiServer* s = self(req);
    if (!s->checkSessionHeader(req)) {
        return sendJson(req, "401 Unauthorized", "{\"ok\":false,\"error\":\"unauthorized\"}");
    }

    String raw;
    if (!readSmallBody(req, raw, 1024)) {
        return sendJson(req, "400 Bad Request", "{\"ok\":false,\"error\":\"invalid_body\"}");
    }

    JsonDocument doc;
    if (deserializeJson(doc, raw) != DeserializationError::Ok) {
        return sendJson(req, "400 Bad Request", "{\"ok\":false,\"error\":\"invalid_json\"}");
    }

    bool persist = doc["save"] | false;
    if (doc["volume_pct"].is<int>()) {
        s->settings_->volumePct = constrain(doc["volume_pct"].as<int>(), 0, 100);
        s->audio_->setVolume(s->settings_->volumePct);
    }
    if (doc["brightness_pct"].is<int>()) {
        s->settings_->brightnessPct = constrain(doc["brightness_pct"].as<int>(), 10, 100);
        s->display_->setBrightness(s->settings_->brightnessPct);
    }
    if (doc["counter_label"].is<const char*>()) {
        s->settings_->counterLabel = doc["counter_label"].as<const char*>();
        s->display_->setCounterLabel(s->settings_->counterLabel.c_str());
    }
    if (doc["lock_mac"] | false) {
        String macStr = s->ap_->getConnectedMac();
        if (DeviceManager::parseMac(macStr, s->settings_->allowedMac)) {
            s->settings_->macAllowlistEnabled = true;
            s->ap_->setPairingOpen(false);
            persist = true;
        }
    }
    if (doc["chime"] | false) {
        s->audio_->playChime();
    }
    if (persist) {
        s->devMgr_->saveSettings(*s->settings_);
    }

    return sendJson(req, "200 OK", "{\"ok\":true}");
}

esp_err_t EspApiServer::handleWsAudio(httpd_req_t* req) {
    EspApiServer* s = self(req);
    int fd = httpd_req_to_sockfd(req);

    // Initial WebSocket HTTP Upgrade handshake
    if (req->method == HTTP_GET) {
        String hdrTok = getHeader(req, "X-Session-Token");
        if (hdrTok.isEmpty()) {
            hdrTok = getQueryParam(req, "token");
        }
        if (!hdrTok.isEmpty() && s->authMgr_->validateSessionToken(hdrTok)) {
            s->wsAuthedFd_ = fd;
            s->audio_->beginPcmStream(true);
            Serial.printf("[WS] Audio socket authenticated via header/token (fd=%d)\n", fd);
        } else {
            s->wsAuthedFd_ = -1; // Must authenticate in first JSON frame
            Serial.printf("[WS] Audio socket opened, awaiting first-frame auth (fd=%d)\n", fd);
        }
        return ESP_OK;
    }

    httpd_ws_frame_t pkt;
    memset(&pkt, 0, sizeof(pkt));
    esp_err_t ret = httpd_ws_recv_frame(req, &pkt, 0);
    if (ret != ESP_OK) {
        return ret;
    }

    if (pkt.type == HTTPD_WS_TYPE_CLOSE) {
        if (fd == s->wsAuthedFd_) {
            s->audio_->endPcmStream();
            s->wsAuthedFd_ = -1;
        }
        return ESP_OK;
    }

    if (pkt.len > 4096) {
        return ESP_FAIL;
    }

    uint8_t stackBuf[2048];
    uint8_t* heapBuf = nullptr;
    uint8_t* payload = stackBuf;
    if (pkt.len > sizeof(stackBuf)) {
        heapBuf = static_cast<uint8_t*>(malloc(pkt.len + 1));
        if (!heapBuf) return ESP_ERR_NO_MEM;
        payload = heapBuf;
    }

    if (pkt.len > 0) {
        pkt.payload = payload;
        ret = httpd_ws_recv_frame(req, &pkt, pkt.len);
        if (ret != ESP_OK) {
            if (heapBuf) free(heapBuf);
            return ret;
        }
    }

    if (pkt.type == HTTPD_WS_TYPE_TEXT) {
        payload[pkt.len] = '\0';
        JsonDocument doc;
        if (deserializeJson(doc, reinterpret_cast<const char*>(payload)) == DeserializationError::Ok) {
            String type = doc["type"] | "";
            if (type == "auth") {
                String tok = doc["session_token"] | "";
                if (s->authMgr_->validateSessionToken(tok)) {
                    s->wsAuthedFd_ = fd;
                    s->audio_->beginPcmStream(true);
                    const char* okMsg = "{\"type\":\"auth_ok\"}";
                    httpd_ws_frame_t resp = {};
                    resp.type    = HTTPD_WS_TYPE_TEXT;
                    resp.payload = reinterpret_cast<uint8_t*>(const_cast<char*>(okMsg));
                    resp.len     = strlen(okMsg);
                    httpd_ws_send_frame(req, &resp);
                } else {
                    const char* errMsg = "{\"type\":\"error\",\"error\":\"unauthorized\"}";
                    httpd_ws_frame_t resp = {};
                    resp.type    = HTTPD_WS_TYPE_TEXT;
                    resp.payload = reinterpret_cast<uint8_t*>(const_cast<char*>(errMsg));
                    resp.len     = strlen(errMsg);
                    httpd_ws_send_frame(req, &resp);
                    if (heapBuf) free(heapBuf);
                    return ESP_FAIL;
                }
            } else if (fd == s->wsAuthedFd_) {
                if (type == "start") {
                    s->audio_->beginPcmStream(true);
                } else if (type == "stop") {
                    s->audio_->endPcmStream();
                }
            }
        }
    } else if (pkt.type == HTTPD_WS_TYPE_BINARY) {
        if (fd != s->wsAuthedFd_) {
            if (heapBuf) free(heapBuf);
            return ESP_FAIL;
        }
        if (!s->audio_->isBusy()) {
            s->audio_->beginPcmStream(true);
        }
        s->audio_->writePcmStream(payload, pkt.len, 60);
    }

    if (heapBuf) free(heapBuf);
    return ESP_OK;
}
