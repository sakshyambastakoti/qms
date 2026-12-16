#pragma once
#include <Arduino.h>
#include <FS.h>

class SdCache {
public:
    bool begin();
    bool isReady() const { return ready_; }

    // Ensures "/qms_audio" exists and returns sanitized cache path
    String getAudioPath(const String& assetName) const;
    bool hasAudioFile(const String& assetName) const;
    File openAudioRead(const String& assetName) const;
    File openAudioWrite(const String& assetName) const;
    bool removeAudioFile(const String& assetName) const;

private:
    bool ready_ = false;
    static String sanitizeName(const String& raw);
};
