#include "auth_manager.h"
#include <Preferences.h>
#include <esp_system.h>
#include <mbedtls/sha256.h>
#include <mbedtls/md.h>
#include <mbedtls/platform_util.h>

namespace {
constexpr const char* SEC_NVS_NS = "qms_sec";
} // namespace

bool AuthManager::begin() {
    mutex_ = xSemaphoreCreateMutex();
    if (!mutex_) return false;
    return loadOrProvisionCredentials();
}

bool AuthManager::loadOrProvisionCredentials() {
    Preferences secPrefs;
    if (!secPrefs.begin(SEC_NVS_NS, true)) {
        return setPin(DEFAULT_PROVISION_PIN);
    }
    size_t saltLen   = secPrefs.getBytesLength("salt");
    size_t secretLen = secPrefs.getBytesLength("secret");
    bool ok = false;
    if (saltLen == 16 && secretLen == 32) {
        secPrefs.getBytes("salt", salt_, 16);
        secPrefs.getBytes("secret", secret_, 32);
        ok = true;
    }
    secPrefs.end();

    if (!ok) {
        return setPin(DEFAULT_PROVISION_PIN);
    }
    credentialsReady_ = true;
    return true;
}

bool AuthManager::setPin(const String& newPin) {
    if (newPin.length() < 4 || newPin.length() > 64) {
        return false;
    }
    uint8_t newSalt[16];
    uint8_t newSecret[32];
    esp_fill_random(newSalt, sizeof(newSalt));
    if (!computePinSecret(newPin, newSalt, newSecret)) {
        mbedtls_platform_zeroize(newSalt, sizeof(newSalt));
        mbedtls_platform_zeroize(newSecret, sizeof(newSecret));
        return false;
    }

    Preferences secPrefs;
    if (!secPrefs.begin(SEC_NVS_NS, false)) {
        mbedtls_platform_zeroize(newSalt, sizeof(newSalt));
        mbedtls_platform_zeroize(newSecret, sizeof(newSecret));
        return false;
    }
    secPrefs.putBytes("salt", newSalt, sizeof(newSalt));
    secPrefs.putBytes("secret", newSecret, sizeof(newSecret));
    secPrefs.end();

    if (mutex_ && xSemaphoreTake(mutex_, portMAX_DELAY) == pdTRUE) {
        memcpy(salt_, newSalt, sizeof(salt_));
        memcpy(secret_, newSecret, sizeof(secret_));
        credentialsReady_ = true;
        sessionToken_     = "";
        nonceValid_       = false;
        failCount_        = 0;
        lockoutLevel_     = 0;
        locked_           = false;
        xSemaphoreGive(mutex_);
    } else {
        memcpy(salt_, newSalt, sizeof(salt_));
        memcpy(secret_, newSecret, sizeof(secret_));
        credentialsReady_ = true;
    }

    mbedtls_platform_zeroize(newSalt, sizeof(newSalt));
    mbedtls_platform_zeroize(newSecret, sizeof(newSecret));
    return true;
}

bool AuthManager::computePinSecret(const String& pin, const uint8_t* salt16, uint8_t* outSecret32) {
    mbedtls_sha256_context ctx;
    mbedtls_sha256_init(&ctx);
    int rc = mbedtls_sha256_starts_ret(&ctx, 0);
    if (rc == 0) rc = mbedtls_sha256_update_ret(&ctx, reinterpret_cast<const unsigned char*>(pin.c_str()), pin.length());
    if (rc == 0) rc = mbedtls_sha256_update_ret(&ctx, salt16, 16);
    if (rc == 0) rc = mbedtls_sha256_finish_ret(&ctx, outSecret32);
    mbedtls_sha256_free(&ctx);
    return rc == 0;
}

bool AuthManager::constantTimeEquals(const uint8_t* a, const uint8_t* b, size_t len) {
    volatile uint8_t diff = 0;
    for (size_t i = 0; i < len; ++i) {
        diff |= (a[i] ^ b[i]);
    }
    return diff == 0;
}

bool AuthManager::constantTimeEqualsStr(const String& a, const String& b) {
    if (a.length() != b.length() || a.isEmpty()) return false;
    volatile uint8_t diff = 0;
    for (size_t i = 0; i < a.length(); ++i) {
        diff |= static_cast<uint8_t>(a[i]) ^ static_cast<uint8_t>(b[i]);
    }
    return diff == 0;
}

bool AuthManager::isLockedOut(uint32_t* outRetryAfterSec) const {
    if (!mutex_) return false;
    bool isLocked = false;
    uint32_t retrySec = 0;
    if (xSemaphoreTake(mutex_, pdMS_TO_TICKS(100)) == pdTRUE) {
        if (locked_) {
            int32_t remMs = static_cast<int32_t>(lockedUntilMs_ - millis());
            if (remMs > 0) {
                isLocked = true;
                retrySec = static_cast<uint32_t>((remMs + 999) / 1000);
            } else {
                // Lockout window elapsed (note: keep lockoutLevel_ until a valid login succeeds)
                const_cast<AuthManager*>(this)->locked_ = false;
            }
        }
        xSemaphoreGive(mutex_);
    }
    if (outRetryAfterSec) *outRetryAfterSec = retrySec;
    return isLocked;
}

ChallengeResponse AuthManager::issueChallenge() {
    ChallengeResponse resp;
    if (!mutex_ || !credentialsReady_) {
        resp.rateLimited = true;
        resp.retryAfterSec = 1;
        return resp;
    }

    if (xSemaphoreTake(mutex_, pdMS_TO_TICKS(200)) == pdTRUE) {
        uint32_t now = millis();
        if (locked_) {
            int32_t remMs = static_cast<int32_t>(lockedUntilMs_ - now);
            if (remMs > 0) {
                resp.rateLimited = true;
                resp.retryAfterSec = static_cast<uint32_t>((remMs + 999) / 1000);
                xSemaphoreGive(mutex_);
                return resp;
            }
            locked_ = false;
        }

        if (lastChallengeMs_ != 0 && (now - lastChallengeMs_) < CHALLENGE_MIN_GAP_MS) {
            resp.rateLimited = true;
            resp.retryAfterSec = 1;
            xSemaphoreGive(mutex_);
            return resp;
        }

        esp_fill_random(nonce_, sizeof(nonce_));
        nonceValid_      = true;
        nonceIssuedMs_   = now;
        lastChallengeMs_ = now;

        resp.nonceHex     = toHex(nonce_, sizeof(nonce_));
        resp.saltHex      = toHex(salt_, sizeof(salt_));
        resp.expiresInSec = NONCE_TTL_MS / 1000;
        xSemaphoreGive(mutex_);
    }
    return resp;
}

AuthVerifyResult AuthManager::verifyAuth(const String& hmacHex) {
    AuthVerifyResult res;
    if (!mutex_ || !credentialsReady_) {
        res.httpStatus = 500;
        res.error = "not_initialized";
        return res;
    }

    if (xSemaphoreTake(mutex_, pdMS_TO_TICKS(200)) == pdTRUE) {
        uint32_t now = millis();

        // Check active brute-force lockout
        if (locked_) {
            int32_t remMs = static_cast<int32_t>(lockedUntilMs_ - now);
            if (remMs > 0) {
                res.httpStatus    = 429;
                res.error         = "locked";
                res.retryAfterSec = static_cast<uint32_t>((remMs + 999) / 1000);
                xSemaphoreGive(mutex_);
                return res;
            }
            locked_ = false;
        }

        uint8_t clientHmac[32]   = {0};
        uint8_t expectedHmac[32] = {0};
        bool formatOk = fromHex(hmacHex, clientHmac, sizeof(clientHmac));
        bool nonceOk  = nonceValid_ && ((now - nonceIssuedMs_) <= NONCE_TTL_MS);

        bool matched = false;
        if (formatOk && nonceOk) {
            const mbedtls_md_info_t* mdInfo = mbedtls_md_info_from_type(MBEDTLS_MD_SHA256);
            if (mdInfo != nullptr &&
                mbedtls_md_hmac(mdInfo, secret_, sizeof(secret_), nonce_, sizeof(nonce_), expectedHmac) == 0) {
                matched = constantTimeEquals(clientHmac, expectedHmac, sizeof(expectedHmac));
            }
        }

        // Single-use nonce: always invalidate after verification attempt
        nonceValid_ = false;
        mbedtls_platform_zeroize(nonce_, sizeof(nonce_));
        mbedtls_platform_zeroize(clientHmac, sizeof(clientHmac));
        mbedtls_platform_zeroize(expectedHmac, sizeof(expectedHmac));

        if (matched) {
            failCount_    = 0;
            lockoutLevel_ = 0;
            locked_       = false;

            uint8_t rawTok[32];
            esp_fill_random(rawTok, sizeof(rawTok));
            sessionToken_ = toHex(rawTok, sizeof(rawTok));
            mbedtls_platform_zeroize(rawTok, sizeof(rawTok));

            res.httpStatus   = 200;
            res.sessionToken = sessionToken_;
        } else {
            failCount_++;
            if (failCount_ >= AUTH_MAX_FAILS) {
                uint32_t shift = min<uint32_t>(lockoutLevel_, 4);
                uint32_t lockSec = min<uint32_t>(AUTH_LOCKOUT_MAX_SEC, AUTH_LOCKOUT_BASE_SEC << shift);
                locked_        = true;
                lockedUntilMs_ = now + (lockSec * 1000UL);
                failCount_     = 0;
                if (lockoutLevel_ < 10) lockoutLevel_++;
                res.retryAfterSec = lockSec;
            }
            res.httpStatus = 401;
            res.error      = nonceOk ? "invalid_hmac" : "invalid_or_expired_nonce";
        }
        xSemaphoreGive(mutex_);
    }
    return res;
}

bool AuthManager::validateSessionToken(const String& token) const {
    if (!mutex_ || token.length() != 64) return false;
    bool valid = false;
    if (xSemaphoreTake(mutex_, pdMS_TO_TICKS(100)) == pdTRUE) {
        if (!sessionToken_.isEmpty()) {
            valid = constantTimeEqualsStr(token, sessionToken_);
        }
        xSemaphoreGive(mutex_);
    }
    return valid;
}

void AuthManager::invalidateSession() {
    if (!mutex_) return;
    if (xSemaphoreTake(mutex_, pdMS_TO_TICKS(100)) == pdTRUE) {
        sessionToken_ = "";
        xSemaphoreGive(mutex_);
    }
}

bool AuthManager::isDuplicateRequestId(const String& reqId) const {
    if (reqId.isEmpty() || !mutex_) return false;
    bool dup = false;
    if (xSemaphoreTake(mutex_, pdMS_TO_TICKS(100)) == pdTRUE) {
        for (size_t i = 0; i < REQUEST_ID_CACHE_SIZE; ++i) {
            if (recentReqIds_[i] == reqId) {
                dup = true;
                break;
            }
        }
        xSemaphoreGive(mutex_);
    }
    return dup;
}

void AuthManager::recordRequestId(const String& reqId) {
    if (reqId.isEmpty() || !mutex_) return;
    if (xSemaphoreTake(mutex_, pdMS_TO_TICKS(100)) == pdTRUE) {
        recentReqIds_[reqIdCursor_] = reqId;
        reqIdCursor_ = (reqIdCursor_ + 1) % REQUEST_ID_CACHE_SIZE;
        xSemaphoreGive(mutex_);
    }
}

String AuthManager::toHex(const uint8_t* data, size_t len) {
    static const char* HEX_CHARS = "0123456789abcdef";
    String out;
    out.reserve(len * 2);
    for (size_t i = 0; i < len; ++i) {
        out += HEX_CHARS[(data[i] >> 4) & 0x0F];
        out += HEX_CHARS[data[i] & 0x0F];
    }
    return out;
}

bool AuthManager::fromHex(const String& hex, uint8_t* out, size_t expectedBytes) {
    if (hex.length() != expectedBytes * 2) return false;
    auto hexVal = [](char c) -> int {
        if (c >= '0' && c <= '9') return c - '0';
        if (c >= 'a' && c <= 'f') return c - 'a' + 10;
        if (c >= 'A' && c <= 'F') return c - 'A' + 10;
        return -1;
    };
    for (size_t i = 0; i < expectedBytes; ++i) {
        int hi = hexVal(hex[i * 2]);
        int lo = hexVal(hex[i * 2 + 1]);
        if (hi < 0 || lo < 0) return false;
        out[i] = static_cast<uint8_t>((hi << 4) | lo);
    }
    return true;
}
