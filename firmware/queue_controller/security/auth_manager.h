#pragma once
#include <Arduino.h>
#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>
#include "../config/device_config.h"

struct ChallengeResponse {
    String nonceHex;
    String saltHex;
    uint32_t expiresInSec = 15;
    bool rateLimited = false;
    uint32_t retryAfterSec = 0;
};

struct AuthVerifyResult {
    int httpStatus = 401; // 200, 400, 401, 429
    String sessionToken;
    String error;
    uint32_t retryAfterSec = 0;
};

class AuthManager {
public:
    bool begin();

    // Provision a new PIN into NVS (generates new 16-byte random salt + SHA256(pin + salt))
    bool setPin(const String& newPin);
    bool hasCredentials() const { return credentialsReady_; }

    ChallengeResponse issueChallenge();
    AuthVerifyResult verifyAuth(const String& hmacHex);

    bool validateSessionToken(const String& token) const;
    void invalidateSession();
    bool isLockedOut(uint32_t* outRetryAfterSec = nullptr) const;
    uint8_t getFailCount() const { return failCount_; }

    // Idempotent request_id replay cache (RAM only)
    bool isDuplicateRequestId(const String& reqId) const;
    void recordRequestId(const String& reqId);

    static String toHex(const uint8_t* data, size_t len);
    static bool fromHex(const String& hex, uint8_t* out, size_t expectedBytes);

private:
    bool loadOrProvisionCredentials();
    static bool computePinSecret(const String& pin, const uint8_t* salt16, uint8_t* outSecret32);
    static bool constantTimeEquals(const uint8_t* a, const uint8_t* b, size_t len);
    static bool constantTimeEqualsStr(const String& a, const String& b);

    mutable SemaphoreHandle_t mutex_ = nullptr;
    bool credentialsReady_ = false;
    uint8_t salt_[16]      = {0};
    uint8_t secret_[32]    = {0};

    // Single-use 16-byte challenge nonce
    bool     nonceValid_      = false;
    uint8_t  nonce_[16]       = {0};
    uint32_t nonceIssuedMs_   = 0;
    uint32_t lastChallengeMs_ = 0;

    // Single active RAM-only 32-byte session token (64 hex chars)
    String sessionToken_;

    // Exponential brute-force lockout state
    uint8_t  failCount_     = 0;
    uint8_t  lockoutLevel_  = 0;
    bool     locked_        = false;
    uint32_t lockedUntilMs_ = 0;

    // RAM-only request_id deduplication ring
    String   recentReqIds_[REQUEST_ID_CACHE_SIZE];
    size_t   reqIdCursor_ = 0;
};
