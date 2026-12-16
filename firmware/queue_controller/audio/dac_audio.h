#pragma once
#include <Arduino.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <freertos/semphr.h>
#include <freertos/ringbuf.h>

class DeviceManager;

class DacAudio {
public:
    bool begin(uint8_t volumePct = 40, DeviceManager* devMgr = nullptr);
    void setVolume(uint8_t volumePct);
    uint8_t getVolume() const { return volumePct_; }

    // Streaming PCM intake (16 kHz, 16-bit signed LE mono PCM)
    // Used by both POST /api/audio/clip and WS /ws/audio
    bool beginPcmStream(bool liveMode);
    size_t writePcmStream(const uint8_t* data, size_t len, uint32_t timeoutMs = 150);
    void endPcmStream();
    void abortPcmStream();

    // Local synthesized Ting-Tong chime (non-blocking)
    bool playChime();

    bool isBusy() const;
    size_t ringBytesUsed() const;
    size_t ringBytesFree() const;

private:
    enum class StreamState {
        Idle,
        Buffering,   // Waiting for 160 ms (5,120 bytes) pre-roll or EOF
        Playing,     // Actively draining 32 KB ring buffer to GPIO 26 DAC DMA
        Chime        // Playing synthesized local chime
    };

    static void audioTaskTrampoline(void* arg);
    void audioTaskLoop();

    void enableDacOutput();
    void disableDacOutput();
    void writeMidpointRamp(bool fadeIn);
    void flushZeroFrames(size_t frames);
    void servicePcmPlayback();
    void serviceChimeChunk();
    void drainRingBuffer();

    bool initialized_           = false;
    volatile StreamState state_ = StreamState::Idle;
    volatile uint8_t volumePct_ = 40;
    volatile bool liveMode_     = false;
    volatile bool streamEof_    = false;
    bool dacActive_             = false;

    DeviceManager* devMgr_      = nullptr;
    SemaphoreHandle_t mutex_    = nullptr;
    RingbufHandle_t ringBuf_    = nullptr;
    TaskHandle_t taskHandle_    = nullptr;

    // Carry-over byte in case RINGBUF_TYPE_BYTEBUF split a 16-bit sample
    bool    hasCarryByte_       = false;
    uint8_t carryByte_          = 0;

    uint32_t lastRxMs_          = 0;
    uint32_t chimeSampleIdx_    = 0;
    uint32_t chimeTotalSamples_ = 0;
};

extern DacAudio audio;
