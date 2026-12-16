#include "cyd_display.h"
#include "../config/pins.h"
#include "../config/device_config.h"
#include <TFT_eSPI.h>

namespace {
TFT_eSPI tft = TFT_eSPI();
constexpr uint8_t BL_PWM_CH = 0;

// Exact Pitch-Black + Glowing Red P10 Bank LED Matrix Palette
constexpr uint16_t COL_BLACK       = 0x0000; // Pure pitch black
constexpr uint16_t COL_DIVIDER     = 0x18E3; // Subtle dark hairline
constexpr uint16_t COL_COUNTER_HDR = 0xAD55; // Clean silver for COUNTER label
constexpr uint16_t COL_SERVING_HDR = 0xCE79; // Crisp light silver for NOW SERVING
constexpr uint16_t COL_BOOT_BG     = 0x0841; // Deep obsidian for boot diagnostics
constexpr uint16_t COL_BOOT_CARD   = 0x10A3;

// Glowing Red LED Dot Colors (outer halo + hot LED die core)
constexpr uint16_t COL_LED_OUTER   = 0xE800; // Deep glowing red
constexpr uint16_t COL_LED_CORE    = 0xFC8C; // Bright glowing red-white LED center
constexpr uint16_t COL_FLASH_OUTER = 0xFA00; // Bright coral-amber flash on call
constexpr uint16_t COL_FLASH_CORE  = 0xFFE8; // Hot yellow-white core on call

constexpr uint16_t COL_DOT_ONLINE  = 0x07EC; // Emerald online indicator
constexpr uint16_t COL_DOT_WAIT    = 0xFD20; // Amber waiting indicator
constexpr uint16_t COL_DOT_AUDIO   = 0x3E7F; // Cyan audio active indicator
constexpr uint16_t COL_DOT_ERR     = 0xF800; // Red lockout indicator

String   lastMainDrawn;
String   lastCtrHdrDrawn;
bool     lastFlashDrawn = false;
uint16_t lastDotCol     = 0;

// Variable-width 11-row Double-Stroke Bank P10 LED Matrix Font
struct GlyphDef {
    char ch;
    uint8_t cols;
    uint16_t rows[11]; // MSB of `cols`-bit width
};

constexpr GlyphDef GLYPHS[] = {
    {' ', 2, {0,0,0,0,0,0,0,0,0,0,0}},
    {':', 2, {0x0,0x0,0x3,0x3,0x0,0x0,0x0,0x3,0x3,0x0,0x0}},
    {'-', 8, {0x00,0x00,0x00,0x00,0xFF,0xFF,0x00,0x00,0x00,0x00,0x00}},
    {'_', 8, {0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0xFF,0xFF}},
    // 0: Double-stroke oval with 2x2 center pip
    {'0', 10, {0x0FC,0x1FE,0x303,0x303,0x333,0x333,0x303,0x303,0x303,0x1FE,0x0FC}},
    {'1', 8,  {0x18,0x38,0x78,0xD8,0x18,0x18,0x18,0x18,0x18,0xFF,0xFF}},
    {'2', 10, {0x0FC,0x1FE,0x303,0x003,0x006,0x03C,0x0F0,0x1C0,0x300,0x3FF,0x3FF}},
    {'3', 10, {0x1FC,0x3FE,0x003,0x003,0x07E,0x07E,0x003,0x003,0x303,0x3FE,0x1FC}},
    {'4', 10, {0x01C,0x03C,0x06C,0x0CC,0x18C,0x30C,0x3FF,0x3FF,0x00C,0x00C,0x00C}},
    {'5', 10, {0x3FF,0x3FF,0x300,0x300,0x3FC,0x3FE,0x003,0x003,0x303,0x3FE,0x1FC}},
    {'6', 10, {0x0FC,0x1FE,0x300,0x300,0x3FC,0x3FE,0x303,0x303,0x303,0x1FE,0x0FC}},
    {'7', 10, {0x3FF,0x3FF,0x003,0x006,0x00C,0x018,0x030,0x060,0x060,0x060,0x060}},
    {'8', 10, {0x0FC,0x1FE,0x303,0x303,0x1FE,0x1FE,0x303,0x303,0x303,0x1FE,0x0FC}},
    {'9', 10, {0x0FC,0x1FE,0x303,0x303,0x303,0x1FF,0x0FF,0x003,0x003,0x1FE,0x0FC}},
    {'A', 10, {0x030,0x078,0x0CC,0x186,0x303,0x3FF,0x3FF,0x303,0x303,0x303,0x303}},
    {'B', 10, {0x3FC,0x3FE,0x303,0x303,0x3FE,0x3FE,0x303,0x303,0x303,0x3FE,0x3FC}},
    {'C', 9,  {0x07E,0x0FF,0x183,0x180,0x180,0x180,0x180,0x180,0x183,0x0FF,0x07E}},
    {'D', 10, {0x3F8,0x3FC,0x306,0x303,0x303,0x303,0x303,0x303,0x306,0x3FC,0x3F8}},
    {'E', 9,  {0x1FF,0x1FF,0x180,0x180,0x1FC,0x1FC,0x180,0x180,0x180,0x1FF,0x1FF}},
    {'F', 9,  {0x1FF,0x1FF,0x180,0x180,0x1FC,0x1FC,0x180,0x180,0x180,0x180,0x180}},
    {'G', 10, {0x0FC,0x1FE,0x303,0x300,0x300,0x33F,0x33F,0x303,0x303,0x1FE,0x0FC}},
    {'H', 10, {0x303,0x303,0x303,0x303,0x3FF,0x3FF,0x303,0x303,0x303,0x303,0x303}},
    {'I', 6,  {0x3F,0x3F,0x0C,0x0C,0x0C,0x0C,0x0C,0x0C,0x0C,0x3F,0x3F}},
    {'J', 9,  {0x07F,0x07F,0x006,0x006,0x006,0x006,0x006,0x186,0x186,0x0FC,0x078}},
    {'K', 10, {0x303,0x306,0x30C,0x318,0x3F0,0x3E0,0x330,0x318,0x30C,0x306,0x303}},
    {'L', 9,  {0x180,0x180,0x180,0x180,0x180,0x180,0x180,0x180,0x180,0x1FF,0x1FF}},
    {'M', 10, {0x303,0x387,0x3CF,0x3FF,0x333,0x303,0x303,0x303,0x303,0x303,0x303}},
    {'N', 10, {0x303,0x383,0x3C3,0x363,0x333,0x31B,0x30F,0x307,0x303,0x303,0x303}},
    {'O', 10, {0x0FC,0x1FE,0x303,0x303,0x303,0x303,0x303,0x303,0x303,0x1FE,0x0FC}},
    {'P', 10, {0x3FC,0x3FE,0x303,0x303,0x3FE,0x3FC,0x300,0x300,0x300,0x300,0x300}},
    {'Q', 10, {0x0FC,0x1FE,0x303,0x303,0x303,0x303,0x303,0x333,0x31E,0x1FE,0x0FB}},
    {'R', 10, {0x3FC,0x3FE,0x303,0x303,0x3FE,0x3FC,0x330,0x318,0x30C,0x306,0x303}},
    {'S', 10, {0x0FC,0x1FE,0x303,0x300,0x1FC,0x0FE,0x003,0x003,0x303,0x1FE,0x0FC}},
    {'T', 10, {0x3FF,0x3FF,0x030,0x030,0x030,0x030,0x030,0x030,0x030,0x030,0x030}},
    {'U', 10, {0x303,0x303,0x303,0x303,0x303,0x303,0x303,0x303,0x303,0x1FE,0x0FC}},
    {'V', 10, {0x303,0x303,0x303,0x303,0x303,0x303,0x186,0x186,0x0CC,0x078,0x030}},
    {'W', 10, {0x303,0x303,0x303,0x303,0x303,0x333,0x333,0x3FF,0x1FE,0x186,0x102}},
    {'X', 10, {0x303,0x303,0x186,0x0CC,0x078,0x078,0x0CC,0x186,0x303,0x303,0x303}},
    {'Y', 10, {0x303,0x303,0x186,0x0CC,0x078,0x030,0x030,0x030,0x030,0x030,0x030}},
    {'Z', 10, {0x3FF,0x3FF,0x006,0x00C,0x018,0x030,0x060,0x0C0,0x180,0x3FF,0x3FF}}
};

const GlyphDef& findGlyph(char raw) {
    char c = static_cast<char>(toupper(static_cast<unsigned char>(raw)));
    for (size_t i = 0; i < sizeof(GLYPHS) / sizeof(GLYPHS[0]); ++i) {
        if (GLYPHS[i].ch == c) return GLYPHS[i];
    }
    return GLYPHS[0];
}

void drawLedPip(int16_t x, int16_t y, int16_t w, int16_t h, uint16_t outerCol, uint16_t coreCol) {
    tft.fillRoundRect(x, y, w, h, 1, outerCol);
    if (w >= 4 && h >= 5) {
        tft.fillRect(x + 1, y + 1, w - 2, h - 2, coreCol);
    }
}

void drawGlyph(
    int16_t x,
    int16_t y,
    int16_t stepX,
    int16_t stepY,
    int16_t dotW,
    int16_t dotH,
    const GlyphDef& g,
    uint16_t outerCol,
    uint16_t coreCol
) {
    uint16_t msb = 1U << (g.cols - 1);
    for (uint8_t r = 0; r < 11; ++r) {
        uint16_t bits = g.rows[r];
        if (bits == 0) continue;
        int16_t py = y + r * stepY;
        for (uint8_t c = 0; c < g.cols; ++c) {
            if (bits & (msb >> c)) {
                drawLedPip(x + c * stepX, py, dotW, dotH, outerCol, coreCol);
            }
        }
    }
}

void renderMainTokenBoard(const String& displayLine, bool flash) {
    tft.fillRect(0, 62, 320, 178, COL_BLACK);

    String line = displayLine;
    line.trim();
    line.toUpperCase();
    if (line.isEmpty()) line = "C1: ---";

    // Sum total matrix columns needed
    int16_t totalCols = 0;
    for (size_t i = 0; i < line.length(); ++i) {
        totalCols += findGlyph(line[i]).cols;
    }

    // Choose crisp stepX/dotW to fit 304 px safely
    int16_t stepX = 5;
    int16_t dotW  = 4;
    int16_t charGap = 5;
    int16_t stepY = 13;
    int16_t dotH  = 9;

    auto calcWidth = [&](int16_t sx, int16_t dw, int16_t gap) -> int16_t {
        int16_t w = 0;
        for (size_t i = 0; i < line.length(); ++i) {
            uint8_t cols = findGlyph(line[i]).cols;
            w += (cols - 1) * sx + dw;
            if (i + 1 < line.length()) w += gap;
        }
        return w;
    };

    int16_t totalW = calcWidth(stepX, dotW, charGap);
    if (totalW > 304) {
        stepX = 4; dotW = 3; charGap = 4; stepY = 12; dotH = 9;
        totalW = calcWidth(stepX, dotW, charGap);
    }
    if (totalW > 308) {
        stepX = 3; dotW = 2; charGap = 3; stepY = 11; dotH = 8;
        totalW = calcWidth(stepX, dotW, charGap);
    }

    int16_t glyphH = 10 * stepY + dotH;
    int16_t curX   = (320 - totalW) / 2;
    int16_t startY = 64 + (170 - glyphH) / 2;

    uint16_t outerCol = flash ? COL_FLASH_OUTER : COL_LED_OUTER;
    uint16_t coreCol  = flash ? COL_FLASH_CORE  : COL_LED_CORE;

    for (size_t i = 0; i < line.length(); ++i) {
        const GlyphDef& g = findGlyph(line[i]);
        drawGlyph(curX, startY, stepX, stepY, dotW, dotH, g, outerCol, coreCol);
        curX += (g.cols - 1) * stepX + dotW + charGap;
    }
}
} // namespace

void display_set_token(const char* text) {
    display.setToken(text ? text : "---", true);
}

bool CydDisplay::begin(uint8_t brightnessPct) {
    mutex_ = xSemaphoreCreateMutex();
    if (!mutex_) return false;

    // 40 kHz ultrasonic PWM eliminates audible backlight buzz on the CYD speaker amp
    ledcSetup(BL_PWM_CH, 40000, 8);
    ledcAttachPin(PIN_TFT_BL, BL_PWM_CH);
    setBrightness(brightnessPct);

    tft.init();
    // Fix CYD panel inversion so 0x0000 is true pitch-black and red is true red
    tft.invertDisplay(true);
    tft.setRotation(1); // Landscape 320x240
    tft.fillScreen(COL_BLACK);

    token_         = "---";
    counterNum_    = "1";
    counterLabel_  = "COUNTER 01";
    statusText_    = "BOOT";
    uiInitialized_ = false;
    dirty_         = true;
    return true;
}

void CydDisplay::setInverted(bool invert) {
    if (!mutex_) return;
    if (xSemaphoreTake(mutex_, pdMS_TO_TICKS(50)) == pdTRUE) {
        tft.invertDisplay(invert);
        uiInitialized_ = false;
        dirty_         = true;
        xSemaphoreGive(mutex_);
    }
}

void CydDisplay::setBrightness(uint8_t brightnessPct) {
    uint8_t clamped = constrain(brightnessPct, 10, 100);
    uint8_t duty = map(clamped, 0, 100, 0, 255);
    ledcWrite(BL_PWM_CH, duty);
}

void CydDisplay::setToken(const char* text, bool flash) {
    setTokenWithCounter(text, nullptr, flash);
}

void CydDisplay::setTokenWithCounter(const char* text, const char* counterNumText, bool flash) {
    if (!mutex_) return;
    if (xSemaphoreTake(mutex_, pdMS_TO_TICKS(50)) == pdTRUE) {
        String nextTok = text ? String(text) : String("---");
        nextTok.trim();
        if (nextTok.isEmpty()) nextTok = "---";

        if (counterNumText) {
            String c(counterNumText);
            c.trim();
            if (!c.isEmpty()) {
                int num = c.toInt();
                counterNum_ = num > 0 ? String(num) : c;
            }
        }

        token_ = nextTok;
        if (flash && nextTok != "---") {
            flashActive_  = true;
            flashUntilMs_ = millis() + 1800;
            statusText_   = "CALLING";
        } else {
            flashActive_ = false;
            statusText_  = (nextTok == "---") ? "READY" : "SERVING";
        }
        dirty_ = true;
        xSemaphoreGive(mutex_);
    }
}

void CydDisplay::setCounterNumber(uint8_t counterNum) {
    if (!mutex_) return;
    if (xSemaphoreTake(mutex_, pdMS_TO_TICKS(50)) == pdTRUE) {
        counterNum_ = String(counterNum == 0 ? 1 : counterNum);
        dirty_      = true;
        xSemaphoreGive(mutex_);
    }
}

void CydDisplay::setCounterLabel(const char* counterLabel) {
    if (!mutex_ || !counterLabel) return;
    if (xSemaphoreTake(mutex_, pdMS_TO_TICKS(50)) == pdTRUE) {
        String next(counterLabel);
        next.trim();
        if (!next.isEmpty()) {
            counterLabel_ = next;
            String digits;
            for (size_t i = 0; i < next.length(); ++i) {
                if (isDigit(next[i])) digits += next[i];
            }
            if (!digits.isEmpty()) {
                int n = digits.toInt();
                counterNum_ = n > 0 ? String(n) : digits;
            }
            dirty_ = true;
        }
        xSemaphoreGive(mutex_);
    }
}

void CydDisplay::setNetworkState(const char* apSsid, const char* apIp, bool clientConnected, bool macLocked, bool authLocked) {
    if (!mutex_) return;
    if (xSemaphoreTake(mutex_, pdMS_TO_TICKS(50)) == pdTRUE) {
        String sSsid = apSsid ? String(apSsid) : apSsid_;
        String sIp   = apIp ? String(apIp) : apIp_;
        if (sSsid != apSsid_ || sIp != apIp_ || clientConnected != clientConnected_ ||
            macLocked != macLocked_ || authLocked != authLocked_) {
            apSsid_          = sSsid;
            apIp_            = sIp;
            clientConnected_ = clientConnected;
            macLocked_       = macLocked;
            authLocked_      = authLocked;
            dirty_           = true;
        }
        xSemaphoreGive(mutex_);
    }
}

void CydDisplay::setAudioBusy(bool busy) {
    if (!mutex_) return;
    if (xSemaphoreTake(mutex_, pdMS_TO_TICKS(20)) == pdTRUE) {
        if (busy != audioBusy_) {
            audioBusy_ = busy;
            dirty_     = true;
        }
        xSemaphoreGive(mutex_);
    }
}

void CydDisplay::setStatusText(const char* statusText) {
    if (!mutex_ || !statusText) return;
    if (xSemaphoreTake(mutex_, pdMS_TO_TICKS(20)) == pdTRUE) {
        statusText_ = String(statusText);
        xSemaphoreGive(mutex_);
    }
}

void CydDisplay::forceRedraw() {
    if (!mutex_) return;
    if (xSemaphoreTake(mutex_, pdMS_TO_TICKS(50)) == pdTRUE) {
        uiInitialized_ = false;
        dirty_         = true;
        xSemaphoreGive(mutex_);
    }
}

String CydDisplay::getCurrentToken() const {
    String out = "---";
    if (mutex_ && xSemaphoreTake(mutex_, pdMS_TO_TICKS(50)) == pdTRUE) {
        out = token_;
        xSemaphoreGive(mutex_);
    }
    return out;
}

void CydDisplay::service() {
    if (!mutex_) return;

    bool shouldDraw = false;
    if (xSemaphoreTake(mutex_, pdMS_TO_TICKS(10)) == pdTRUE) {
        if (flashActive_ && millis() >= flashUntilMs_) {
            flashActive_ = false;
            statusText_  = (token_ == "---") ? "READY" : "SERVING";
            dirty_       = true;
        }
        shouldDraw = dirty_;
        xSemaphoreGive(mutex_);
    }

    if (shouldDraw) {
        renderDashboard();
    }
}

void CydDisplay::renderDashboard() {
    String tok, ctrNum, ctrHdr;
    bool cliOk = false, authLock = false, busy = false, flash = false;

    if (xSemaphoreTake(mutex_, pdMS_TO_TICKS(50)) == pdTRUE) {
        tok      = token_;
        ctrNum   = counterNum_;
        ctrHdr   = counterLabel_;
        cliOk    = clientConnected_;
        authLock = authLocked_;
        busy     = audioBusy_;
        flash    = flashActive_;
        dirty_   = false;
        xSemaphoreGive(mutex_);
    } else {
        return;
    }

    if (!uiInitialized_) {
        tft.fillScreen(COL_BLACK);
        lastMainDrawn   = "";
        lastCtrHdrDrawn = "";
        lastFlashDrawn  = false;
        lastDotCol      = 0xFFFF;
        uiInitialized_  = true;
    }

    // Header Line 1: COUNTER 01  |  Header Line 2: NOW SERVING
    if (ctrHdr != lastCtrHdrDrawn) {
        tft.fillRect(0, 0, 320, 60, COL_BLACK);
        tft.setTextDatum(MC_DATUM);
        tft.setTextColor(COL_COUNTER_HDR, COL_BLACK);
        tft.drawString(ctrHdr, 160, 14, 2);

        tft.setTextColor(COL_SERVING_HDR, COL_BLACK);
        tft.drawString("NOW SERVING", 160, 39, 4);
        tft.drawFastHLine(24, 58, 272, COL_DIVIDER);
        lastCtrHdrDrawn = ctrHdr;
        lastDotCol      = 0xFFFF; // Redraw corner dot over cleared header
    }

    // Tiny 3px status dot in top-right corner
    uint16_t dotCol = authLock ? COL_DOT_ERR : (busy ? COL_DOT_AUDIO : (cliOk ? COL_DOT_ONLINE : COL_DOT_WAIT));
    if (dotCol != lastDotCol) {
        tft.fillCircle(308, 12, 3, dotCol);
        lastDotCol = dotCol;
    }

    // Main LED Board: "C1: 001" (or "C1: ---")
    String mainLine = "C" + ctrNum + ": " + tok;
    if (mainLine != lastMainDrawn || flash != lastFlashDrawn) {
        renderMainTokenBoard(mainLine, flash);
        lastMainDrawn  = mainLine;
        lastFlashDrawn = flash;
    }
}

void CydDisplay::showBootInfoScreen(const BootDisplayInfo& info) {
    uiInitialized_ = false;
    tft.fillScreen(COL_BOOT_BG);

    tft.fillRect(0, 0, 320, 30, COL_BOOT_CARD);
    tft.setTextDatum(ML_DATUM);
    tft.setTextColor(COL_DOT_AUDIO, COL_BOOT_CARD);
    tft.drawString("QMS CYD BOOT INFO", 12, 15, 2);
    tft.setTextDatum(MR_DATUM);
    tft.setTextColor(COL_COUNTER_HDR, COL_BOOT_CARD);
    tft.drawString("v" + info.fwVersion, 308, 15, 2);

    auto row = [](int16_t y, const char* key, const String& val, uint16_t valCol) {
        tft.setTextDatum(TL_DATUM);
        tft.setTextColor(COL_COUNTER_HDR, COL_BOOT_BG);
        tft.drawString(key, 14, y, 2);
        tft.setTextColor(valCol, COL_BOOT_BG);
        tft.drawString(val, 112, y, 2);
    };

    row(38,  "Hardware:", info.model, TFT_WHITE);
    row(58,  "SoftAP:",   info.apSsid + " (Ch " + String(info.apChannel) + ")", COL_DOT_AUDIO);
    row(78,  "API IP:",   info.apIp + " (Opt3 OFF)", COL_DOT_ONLINE);
    row(98,  "MAC Lock:", info.macLocked ? ("LOCKED " + info.allowedMac) : String("OPEN (Hold BOOT 3s)"), info.macLocked ? COL_DOT_ONLINE : COL_DOT_WAIT);
    row(118, "Client:",   info.clientConnected ? ("Connected " + info.clientMac) : String("Waiting for PC ESP-LINK..."), info.clientConnected ? COL_DOT_ONLINE : COL_DOT_WAIT);
    row(138, "Counter:",  info.counterLabel + " (#" + String(info.counterNumber) + ")", TFT_WHITE);
    row(158, "Audio:",    "GPIO26 DAC | 16kHz | Vol " + String(info.volumePct) + "%", TFT_WHITE);
    row(178, "System:",   String("SD: ") + (info.sdReady ? "OK" : "NONE") + " | WDT: 5s | Bri: " + String(info.brightnessPct) + "%", COL_COUNTER_HDR);

    tft.drawFastHLine(12, 206, 296, COL_DIVIDER);
    tft.setTextDatum(MC_DATUM);
    tft.setTextColor(COL_DOT_ONLINE, COL_BOOT_BG);
    tft.drawString("Starting NOW SERVING Display...", 160, 222, 2);
}

void CydDisplay::showOtaProgress(const String& title, uint8_t pct) {
    uiInitialized_ = false;
    tft.fillScreen(COL_BLACK);
    tft.setTextDatum(MC_DATUM);
    tft.setTextColor(COL_DOT_AUDIO, COL_BLACK);
    tft.drawString(title, 160, 82, 4);

    tft.drawRect(30, 120, 260, 24, TFT_WHITE);
    int barW = map(constrain(pct, 0, 100), 0, 100, 0, 256);
    tft.fillRect(32, 122, barW, 20, COL_DOT_ONLINE);

    tft.setTextColor(TFT_WHITE, COL_BLACK);
    tft.drawString(String(pct) + "%", 160, 165, 4);
}
