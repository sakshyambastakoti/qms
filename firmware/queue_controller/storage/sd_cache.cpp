#include "sd_cache.h"
#include "../config/pins.h"
#include <SPI.h>
#include <SD.h>

namespace {
SPIClass sdSpi(VSPI);
constexpr const char* AUDIO_DIR = "/qms_audio";
} // namespace

bool SdCache::begin() {
    sdSpi.begin(PIN_SD_SCK, PIN_SD_MISO, PIN_SD_MOSI, PIN_SD_CS);
    if (!SD.begin(PIN_SD_CS, sdSpi, 20000000)) {
        ready_ = false;
        return false;
    }
    if (!SD.exists(AUDIO_DIR)) {
        SD.mkdir(AUDIO_DIR);
    }
    ready_ = true;
    return true;
}

String SdCache::sanitizeName(const String& raw) {
    String out;
    out.reserve(raw.length());
    for (size_t i = 0; i < raw.length(); ++i) {
        char c = raw[i];
        if (isAlphaNumeric(c) || c == '_' || c == '-' || c == '.') {
            out += c;
        }
    }
    if (out.isEmpty()) out = "clip.wav";
    return out;
}

String SdCache::getAudioPath(const String& assetName) const {
    return String(AUDIO_DIR) + "/" + sanitizeName(assetName);
}

bool SdCache::hasAudioFile(const String& assetName) const {
    if (!ready_) return false;
    String path = getAudioPath(assetName);
    if (!SD.exists(path)) return false;
    File f = SD.open(path, FILE_READ);
    bool valid = f && f.size() > 44;
    if (f) f.close();
    return valid;
}

File SdCache::openAudioRead(const String& assetName) const {
    if (!ready_) return File();
    return SD.open(getAudioPath(assetName), FILE_READ);
}

File SdCache::openAudioWrite(const String& assetName) const {
    if (!ready_) return File();
    return SD.open(getAudioPath(assetName), FILE_WRITE);
}

bool SdCache::removeAudioFile(const String& assetName) const {
    if (!ready_) return false;
    String path = getAudioPath(assetName);
    return SD.exists(path) ? SD.remove(path) : true;
}
