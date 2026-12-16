#include "dac_audio.h"
#include "../config/pins.h"
#include "../config/device_config.h"
#include "../system/device_manager.h"
#include <driver/i2s.h>
#include <driver/dac.h>
#include <math.h>

namespace {
constexpr i2s_port_t DAC_I2S_PORT   = I2S_NUM_0;
constexpr size_t DMA_BUF_COUNT      = 8;
constexpr size_t DMA_BUF_LEN        = 256; // Per architecture spec: dma_buf_count=8, dma_buf_len=256
constexpr size_t CHUNK_SAMPLES      = 256; // 16 ms per write chunk at 16 kHz
constexpr float  TWO_PI_F           = 6.2831853f;
constexpr uint32_t LIVE_IDLE_TIMEOUT_MS = 1500;
} // namespace

bool DacAudio::begin(uint8_t volumePct, DeviceManager* devMgr) {
    devMgr_ = devMgr;
    setVolume(volumePct);

    mutex_ = xSemaphoreCreateMutex();
    if (!mutex_) return false;

    ringBuf_ = xRingbufferCreate(AUDIO_RINGBUF_BYTES, RINGBUF_TYPE_BYTEBUF);
    if (!ringBuf_) return false;

    i2s_config_t cfg = {};
    cfg.mode                 = static_cast<i2s_mode_t>(I2S_MODE_MASTER | I2S_MODE_TX | I2S_MODE_DAC_BUILT_IN);
    cfg.sample_rate          = AUDIO_SAMPLE_RATE;
    cfg.bits_per_sample      = I2S_BITS_PER_SAMPLE_16BIT;
    cfg.channel_format       = I2S_CHANNEL_FMT_RIGHT_LEFT;
    cfg.communication_format = I2S_COMM_FORMAT_STAND_MSB;
    cfg.intr_alloc_flags     = ESP_INTR_FLAG_LEVEL1;
    cfg.dma_buf_count        = DMA_BUF_COUNT;
    cfg.dma_buf_len          = DMA_BUF_LEN;
    cfg.use_apll             = true;
    cfg.tx_desc_auto_clear   = true; // Silence instead of repeating buzz on underrun

    if (i2s_driver_install(DAC_I2S_PORT, &cfg, 0, nullptr) != ESP_OK) {
        return false;
    }

    // CRITICAL FOR CYD: DAC Channel 2 (GPIO 26) ONLY — never touch GPIO 25 (Touch CLK)!
    if (i2s_set_dac_mode(I2S_DAC_CHANNEL_LEFT_EN) != ESP_OK) {
        i2s_driver_uninstall(DAC_I2S_PORT);
        return false;
    }

    initialized_ = true;
    disableDacOutput();

    // Core-1 high-priority audio task (priority 4 > loopTask priority 1)
    xTaskCreatePinnedToCore(
        audioTaskTrampoline,
        "qms_audio_pcm",
        4096,
        this,
        4,
        &taskHandle_,
        1
    );

    return taskHandle_ != nullptr;
}

void DacAudio::audioTaskTrampoline(void* arg) {
    static_cast<DacAudio*>(arg)->audioTaskLoop();
}

void DacAudio::audioTaskLoop() {
    if (devMgr_) {
        devMgr_->registerCurrentTaskToWatchdog();
    }

    for (;;) {
        if (devMgr_) {
            devMgr_->feedWatchdog();
        }

        StreamState st = state_;
        if (st == StreamState::Buffering) {
            size_t used = ringBytesUsed();
            if (used >= AUDIO_PREROLL_BYTES || (streamEof_ && used > 0)) {
                if (xSemaphoreTake(mutex_, pdMS_TO_TICKS(50)) == pdTRUE) {
                    enableDacOutput();
                    state_ = StreamState::Playing;
                    xSemaphoreGive(mutex_);
                }
            } else if (streamEof_ && used == 0) {
                if (xSemaphoreTake(mutex_, pdMS_TO_TICKS(50)) == pdTRUE) {
                    state_ = StreamState::Idle;
                    disableDacOutput();
                    xSemaphoreGive(mutex_);
                }
            } else if (liveMode_ && (millis() - lastRxMs_ > LIVE_IDLE_TIMEOUT_MS)) {
                if (xSemaphoreTake(mutex_, pdMS_TO_TICKS(50)) == pdTRUE) {
                    drainRingBuffer();
                    state_ = StreamState::Idle;
                    disableDacOutput();
                    xSemaphoreGive(mutex_);
                }
            }
            vTaskDelay(pdMS_TO_TICKS(4));
        } else if (st == StreamState::Playing) {
            servicePcmPlayback();
            vTaskDelay(pdMS_TO_TICKS(2));
        } else if (st == StreamState::Chime) {
            serviceChimeChunk();
            vTaskDelay(pdMS_TO_TICKS(2));
        } else {
            vTaskDelay(pdMS_TO_TICKS(15));
        }
    }
}

void DacAudio::setVolume(uint8_t volumePct) {
    volumePct_ = constrain(volumePct, 0, 100);
}

void DacAudio::enableDacOutput() {
    if (!initialized_ || dacActive_) return;
    dac_output_enable(DAC_CHANNEL_2);
    i2s_set_dac_mode(I2S_DAC_CHANNEL_LEFT_EN);
    i2s_start(DAC_I2S_PORT);
    dacActive_ = true;
    writeMidpointRamp(true);
}

void DacAudio::disableDacOutput() {
    if (!initialized_) return;
    if (dacActive_) {
        writeMidpointRamp(false);
        dacActive_ = false;
    }
    i2s_stop(DAC_I2S_PORT);
    i2s_set_dac_mode(I2S_DAC_CHANNEL_DISABLE);
    dac_output_disable(DAC_CHANNEL_2);
    // High-Z on GPIO 26 when idle prevents digital/Wi-Fi buzz on SC8002B
    pinMode(PIN_AUDIO_DAC, INPUT);
}

void DacAudio::writeMidpointRamp(bool fadeIn) {
    constexpr size_t RAMP_FRAMES = 256;
    uint16_t buf[RAMP_FRAMES * 2];
    for (size_t i = 0; i < RAMP_FRAMES; ++i) {
        uint8_t val = fadeIn
            ? static_cast<uint8_t>((128 * i) / RAMP_FRAMES)
            : static_cast<uint8_t>(128 - ((128 * i) / RAMP_FRAMES));
        uint16_t word = static_cast<uint16_t>(val) << 8;
        buf[i * 2]     = word;
        buf[i * 2 + 1] = word;
    }
    size_t written = 0;
    i2s_write(DAC_I2S_PORT, buf, sizeof(buf), &written, pdMS_TO_TICKS(50));
}

void DacAudio::flushZeroFrames(size_t frames) {
    uint16_t buf[CHUNK_SAMPLES * 2];
    uint16_t midWord = static_cast<uint16_t>(128) << 8;
    size_t remaining = frames;
    while (remaining > 0) {
        size_t batch = min(remaining, CHUNK_SAMPLES);
        for (size_t i = 0; i < batch; ++i) {
            buf[i * 2]     = midWord;
            buf[i * 2 + 1] = midWord;
        }
        size_t written = 0;
        i2s_write(DAC_I2S_PORT, buf, batch * 4, &written, pdMS_TO_TICKS(50));
        remaining -= batch;
    }
}

void DacAudio::drainRingBuffer() {
    if (!ringBuf_) return;
    size_t itemSize = 0;
    while (void* p = xRingbufferReceiveUpTo(ringBuf_, &itemSize, 0, 1024)) {
        vRingbufferReturnItem(ringBuf_, p);
    }
    hasCarryByte_ = false;
    carryByte_    = 0;
}

bool DacAudio::beginPcmStream(bool liveMode) {
    if (!initialized_ || !mutex_ || !ringBuf_) return false;
    if (xSemaphoreTake(mutex_, pdMS_TO_TICKS(200)) == pdTRUE) {
        drainRingBuffer();
        liveMode_     = liveMode;
        streamEof_    = false;
        hasCarryByte_ = false;
        lastRxMs_     = millis();
        state_        = StreamState::Buffering;
        xSemaphoreGive(mutex_);
        return true;
    }
    return false;
}

size_t DacAudio::writePcmStream(const uint8_t* data, size_t len, uint32_t timeoutMs) {
    if (!initialized_ || !ringBuf_ || !data || len == 0) return 0;
    if (state_ == StreamState::Idle || state_ == StreamState::Chime) {
        return 0;
    }

    size_t offset = 0;
    uint32_t start = millis();
    while (offset < len) {
        size_t freeBytes = xRingbufferGetCurFreeSize(ringBuf_);
        if (freeBytes > 0) {
            size_t chunk = min(len - offset, freeBytes);
            if (xRingbufferSend(ringBuf_, data + offset, chunk, pdMS_TO_TICKS(10)) == pdTRUE) {
                offset += chunk;
                lastRxMs_ = millis();
                continue;
            }
        }
        if ((millis() - start) >= timeoutMs) {
            break;
        }
        vTaskDelay(pdMS_TO_TICKS(2));
    }
    return offset;
}

void DacAudio::endPcmStream() {
    if (!initialized_ || !mutex_) return;
    if (xSemaphoreTake(mutex_, pdMS_TO_TICKS(100)) == pdTRUE) {
        streamEof_ = true;
        xSemaphoreGive(mutex_);
    }
}

void DacAudio::abortPcmStream() {
    if (!initialized_ || !mutex_) return;
    if (xSemaphoreTake(mutex_, pdMS_TO_TICKS(200)) == pdTRUE) {
        streamEof_ = true;
        drainRingBuffer();
        state_ = StreamState::Idle;
        disableDacOutput();
        xSemaphoreGive(mutex_);
    }
}

bool DacAudio::playChime() {
    if (!initialized_ || !mutex_) return false;
    if (xSemaphoreTake(mutex_, pdMS_TO_TICKS(150)) == pdTRUE) {
        drainRingBuffer();
        streamEof_         = false;
        liveMode_          = false;
        chimeSampleIdx_    = 0;
        chimeTotalSamples_ = AUDIO_SAMPLE_RATE * 90 / 100; // 900 ms Ting-Tong
        enableDacOutput();
        state_             = StreamState::Chime;
        xSemaphoreGive(mutex_);
        return true;
    }
    return false;
}

bool DacAudio::isBusy() const {
    return state_ != StreamState::Idle;
}

size_t DacAudio::ringBytesUsed() const {
    if (!ringBuf_) return 0;
    size_t freeSz = xRingbufferGetCurFreeSize(ringBuf_);
    return (AUDIO_RINGBUF_BYTES > freeSz) ? (AUDIO_RINGBUF_BYTES - freeSz) : 0;
}

size_t DacAudio::ringBytesFree() const {
    if (!ringBuf_) return 0;
    return xRingbufferGetCurFreeSize(ringBuf_);
}

void DacAudio::servicePcmPlayback() {
    if (xSemaphoreTake(mutex_, pdMS_TO_TICKS(20)) != pdTRUE) {
        return;
    }

    if (state_ != StreamState::Playing) {
        xSemaphoreGive(mutex_);
        return;
    }

    uint8_t rawBuf[CHUNK_SAMPLES * 2 + 1];
    size_t rawLen = 0;

    if (hasCarryByte_) {
        rawBuf[0]     = carryByte_;
        rawLen        = 1;
        hasCarryByte_ = false;
    }

    size_t maxRead = (CHUNK_SAMPLES * 2) - rawLen;
    size_t itemSz  = 0;
    void* ptr      = xRingbufferReceiveUpTo(ringBuf_, &itemSz, pdMS_TO_TICKS(4), maxRead);
    if (ptr != nullptr && itemSz > 0) {
        memcpy(rawBuf + rawLen, ptr, itemSz);
        rawLen += itemSz;
        vRingbufferReturnItem(ringBuf_, ptr);
    }

    if (rawLen == 0) {
        if (streamEof_) {
            // Drain DMA cleanly and power down DAC
            flushZeroFrames(DMA_BUF_LEN);
            state_ = StreamState::Idle;
            disableDacOutput();
        } else if (liveMode_ && (millis() - lastRxMs_ > LIVE_IDLE_TIMEOUT_MS)) {
            flushZeroFrames(DMA_BUF_LEN);
            state_ = StreamState::Idle;
            disableDacOutput();
        } else if (liveMode_) {
            // Brief Wi-Fi jitter: push silence midpoint (auto_clear also protects) and re-buffer if dry
            flushZeroFrames(64);
            if (ringBytesUsed() == 0 && (millis() - lastRxMs_ > 300)) {
                state_ = StreamState::Buffering;
            }
        }
        xSemaphoreGive(mutex_);
        return;
    }

    if ((rawLen & 1U) != 0) {
        carryByte_    = rawBuf[rawLen - 1];
        hasCarryByte_ = true;
        rawLen--;
    }

    size_t frames = rawLen / 2;
    if (frames > 0) {
        uint16_t outBuf[CHUNK_SAMPLES * 2];
        // Scale to 75% headroom at 100% volume so CYD's SC8002B never saturates
        int32_t gainQ8 = (static_cast<int32_t>(volumePct_) * 192) / 100;

        for (size_t i = 0; i < frames; ++i) {
            int16_t s16 = static_cast<int16_t>(
                static_cast<uint16_t>(rawBuf[i * 2]) |
                (static_cast<uint16_t>(rawBuf[i * 2 + 1]) << 8)
            );
            int32_t s8     = s16 >> 8;
            int32_t scaled = (s8 * gainQ8) >> 8;
            int32_t dac8   = constrain(128 + scaled, 0, 255);
            uint16_t word  = static_cast<uint16_t>(dac8) << 8;

            outBuf[i * 2]     = word;
            outBuf[i * 2 + 1] = word;
        }

        size_t written = 0;
        i2s_write(DAC_I2S_PORT, outBuf, frames * 4, &written, pdMS_TO_TICKS(100));
    }

    xSemaphoreGive(mutex_);
}

void DacAudio::serviceChimeChunk() {
    if (xSemaphoreTake(mutex_, pdMS_TO_TICKS(20)) != pdTRUE) {
        return;
    }
    if (state_ != StreamState::Chime) {
        xSemaphoreGive(mutex_);
        return;
    }

    uint16_t outBuf[CHUNK_SAMPLES * 2];
    uint32_t splitSample = AUDIO_SAMPLE_RATE * 32 / 100; // 320 ms E5 -> 580 ms C5
    size_t frames = 0;
    float maxAmp = (static_cast<float>(volumePct_) / 100.0f) * 85.0f;

    while (frames < CHUNK_SAMPLES && chimeSampleIdx_ < chimeTotalSamples_) {
        bool firstTone    = chimeSampleIdx_ < splitSample;
        float freq        = firstTone ? 659.25f : 523.25f;
        uint32_t localIdx = firstTone ? chimeSampleIdx_ : (chimeSampleIdx_ - splitSample);
        uint32_t localLen = firstTone ? splitSample : (chimeTotalSamples_ - splitSample);

        float tSec  = static_cast<float>(localIdx) / static_cast<float>(AUDIO_SAMPLE_RATE);
        float tNorm = static_cast<float>(localIdx) / static_cast<float>(localLen);

        float attack = (localIdx < 192) ? (static_cast<float>(localIdx) / 192.0f) : 1.0f;
        float env    = attack * expf(-3.8f * tNorm);

        float wave = 0.88f * sinf(TWO_PI_F * freq * tSec) +
                     0.12f * sinf(TWO_PI_F * (freq * 2.0f) * tSec) * expf(-7.0f * tNorm);

        int32_t dac8  = constrain(128 + static_cast<int32_t>(wave * maxAmp * env), 0, 255);
        uint16_t word = static_cast<uint16_t>(dac8) << 8;

        outBuf[frames * 2]     = word;
        outBuf[frames * 2 + 1] = word;
        ++frames;
        ++chimeSampleIdx_;
    }

    if (frames > 0) {
        size_t written = 0;
        i2s_write(DAC_I2S_PORT, outBuf, frames * 4, &written, pdMS_TO_TICKS(100));
    }

    if (chimeSampleIdx_ >= chimeTotalSamples_) {
        flushZeroFrames(DMA_BUF_LEN);
        state_ = StreamState::Idle;
        disableDacOutput();
    }

    xSemaphoreGive(mutex_);
}
