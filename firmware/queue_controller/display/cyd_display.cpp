#include "cyd_display.h"
#include "../config/pins.h"
#include "../config/device_config.h"
#include <TFT_eSPI.h>

namespace {
TFT_eSPI tft = TFT_eSPI();
constexpr uint8_t BL_PWM_CH = 0;

// Pitch-Black + Minimal Slate Pill + Red 7-Segment LED Palette
constexpr uint16_t COL_BLACK       = 0x0000; // Pure pitch black
constexpr uint16_t COL_PILL_BG     = 0x0842; // Subtle dark slate inside top pill
constexpr uint16_t COL_PILL_BORDER = 0x7BCF; // Clean silver-gray pill border
constexpr uint16_t COL_HDR_TEXT    = 0xEF7D; // Crisp off-white for Counter / Now Serving
constexpr uint16_t COL_HDR_DIV     = 0x9CF3; // Vertical divider inside pill
constexpr uint16_t COL_DIVIDER     = 0x18E3; // Subtle dark hairline for boot/OTA screens
constexpr uint16_t COL_COUNTER_HDR = 0xAD55; // Boot screen muted silver
constexpr uint16_t COL_BOOT_BG     = 0x0841; // Deep obsidian for boot diagnostics
constexpr uint16_t COL_BOOT_CARD   = 0x10A3;

// Red 7-Segment LED Colors (saturated LED red outer + bright glowing center)
constexpr uint16_t COL_SEG_OUTER   = 0xE800; // Deep saturated LED red
constexpr uint16_t COL_SEG_CORE    = 0xF862; // Bright glowing red core
constexpr uint16_t COL_FLASH_OUTER = 0xFA40; // Brief call-flash coral-red
constexpr uint16_t COL_FLASH_CORE  = 0xFDE6; // Brief call-flash highlight

constexpr uint16_t COL_DOT_ONLINE  = 0x07EC; // Emerald online indicator
constexpr uint16_t COL_DOT_WAIT    = 0xFD20; // Amber waiting indicator
constexpr uint16_t COL_DOT_AUDIO   = 0x3E7F; // Cyan audio active indicator
constexpr uint16_t COL_DOT_ERR     = 0xF800; // Red lockout indicator

String   lastMainDrawn;
bool     lastHeaderDrawn = false;
bool     lastFlashDrawn  = false;
uint16_t lastDotCol      = 0xFFFF;

// Standard 7-segment bitmasks:
// bit0=A(top), bit1=B(top-right), bit2=C(bot-right), bit3=D(bot),
// bit4=E(bot-left), bit5=F(top-left), bit6=G(mid)
uint8_t getSevenSegMask(char raw) {
    char c = static_cast<char>(toupper(static_cast<unsigned char>(raw)));
    switch (c) {
        case '0': case 'O': return 0x3F;
        case '1':           return 0x06;
        case '2': case 'Z': return 0x5B;
        case '3':           return 0x4F;
        case '4':           return 0x66;
        case '5': case 'S': return 0x6D;
        case '6':           return 0x7D;
        case '7':           return 0x07;
        case '8':           return 0x7F;
        case '9':           return 0x6F;
        case 'A':           return 0x77;
        case 'B':           return 0x7C; // b
        case 'C':           return 0x39;
        case 'D':           return 0x5E; // d
        case 'E':           return 0x79;
        case 'F':           return 0x71;
        case 'G':           return 0x3D;
        case 'H':           return 0x76;
        case 'I':           return 0x30;
        case 'J':           return 0x1E;
        case 'L':           return 0x38;
        case 'N':           return 0x54; // n
        case 'P':           return 0x73;
        case 'Q':           return 0x67;
        case 'R':           return 0x50; // r
        case 'T':           return 0x78; // t
        case 'U':           return 0x3E;
        case 'Y':           return 0x6E;
        case '-':           return 0x40;
        case '_':           return 0x08;
        default:            return 0x00;
    }
}

void drawHorizSeg(int16_t x, int16_t y, int16_t len, int16_t thick, uint16_t outerCol, uint16_t coreCol) {
    if (len <= thick) return;
    int16_t b = thick / 2;
    int16_t midY = y + b;
    int16_t rectW = len - 2 * b;

    // Outer hexagonal beveled segment
    tft.fillRect(x + b, y, rectW, thick, outerCol);
    tft.fillTriangle(x, midY, x + b, y, x + b, y + thick - 1, outerCol);
    tft.fillTriangle(x + len - 1, midY, x + len - b - 1, y, x + len - b - 1, y + thick - 1, outerCol);

    // Inner bright LED die highlight
    if (thick >= 6 && rectW > 2) {
        tft.fillRect(x + b, y + 1, rectW, thick - 2, coreCol);
    }
}

void drawVertSeg(int16_t x, int16_t y, int16_t len, int16_t thick, uint16_t outerCol, uint16_t coreCol) {
    if (len <= thick) return;
    int16_t b = thick / 2;
    int16_t midX = x + b;
    int16_t rectH = len - 2 * b;

    // Outer hexagonal beveled segment
    tft.fillRect(x, y + b, thick, rectH, outerCol);
    tft.fillTriangle(midX, y, x, y + b, x + thick - 1, y + b, outerCol);
    tft.fillTriangle(midX, y + len - 1, x, y + len - b - 1, x + thick - 1, y + len - b - 1, outerCol);

    // Inner bright LED die highlight
    if (thick >= 6 && rectH > 2) {
        tft.fillRect(x + 1, y + b, thick - 2, rectH, coreCol);
    }
}

void drawSevenSegChar(
    int16_t x,
    int16_t y,
    int16_t w,
    int16_t h,
    int16_t t,
    char ch,
    uint16_t outerCol,
    uint16_t coreCol
) {
    const int16_t g = 2; // Clean gap between chamfered ends
    const int16_t halfH = h / 2;
    const int16_t hSegX = x + t / 2 + g;
    const int16_t hSegLen = w - t - 2 * g;
    const int16_t vTopY = y + t / 2 + g;
    const int16_t vTopLen = halfH - t / 2 - g - 1;
    const int16_t vBotY = y + halfH + 1;
    const int16_t vBotLen = h - halfH - t / 2 - g - 1;

    uint8_t mask = getSevenSegMask(ch);
    if (mask == 0) {
        char up = static_cast<char>(toupper(static_cast<unsigned char>(ch)));
        if (up == 'K' || up == 'M' || up == 'V' || up == 'W' || up == 'X') {
            // Draw crisp segmented fallback for rare non-7seg letters
            if (up == 'V' || up == 'W') {
                drawVertSeg(x, vTopY, vTopLen, t, outerCol, coreCol);
                drawVertSeg(x + w - t, vTopY, vTopLen, t, outerCol, coreCol);
                drawVertSeg(x, vBotY, vBotLen, t, outerCol, coreCol);
                drawVertSeg(x + w - t, vBotY, vBotLen, t, outerCol, coreCol);
                drawHorizSeg(hSegX, y + h - t, hSegLen, t, outerCol, coreCol);
                if (up == 'W') {
                    drawVertSeg(x + (w - t) / 2, vBotY, vBotLen, t, outerCol, coreCol);
                }
            } else if (up == 'M') {
                drawVertSeg(x, vTopY, vTopLen, t, outerCol, coreCol);
                drawVertSeg(x + w - t, vTopY, vTopLen, t, outerCol, coreCol);
                drawVertSeg(x, vBotY, vBotLen, t, outerCol, coreCol);
                drawVertSeg(x + w - t, vBotY, vBotLen, t, outerCol, coreCol);
                drawHorizSeg(hSegX, y, hSegLen, t, outerCol, coreCol);
                drawVertSeg(x + (w - t) / 2, vTopY, vTopLen, t, outerCol, coreCol);
            } else {
                // K / X
                drawVertSeg(x, vTopY, vTopLen, t, outerCol, coreCol);
                drawVertSeg(x, vBotY, vBotLen, t, outerCol, coreCol);
                drawHorizSeg(hSegX, y + halfH - t / 2, hSegLen, t, outerCol, coreCol);
                drawVertSeg(x + w - t, vTopY, vTopLen, t, outerCol, coreCol);
                drawVertSeg(x + w - t, vBotY, vBotLen, t, outerCol, coreCol);
            }
        }
        return;
    }

    if (mask & 0x01) drawHorizSeg(hSegX, y, hSegLen, t, outerCol, coreCol);                 // A
    if (mask & 0x02) drawVertSeg(x + w - t, vTopY, vTopLen, t, outerCol, coreCol);        // B
    if (mask & 0x04) drawVertSeg(x + w - t, vBotY, vBotLen, t, outerCol, coreCol);        // C
    if (mask & 0x08) drawHorizSeg(hSegX, y + h - t, hSegLen, t, outerCol, coreCol);         // D
    if (mask & 0x10) drawVertSeg(x, vBotY, vBotLen, t, outerCol, coreCol);                // E
    if (mask & 0x20) drawVertSeg(x, vTopY, vTopLen, t, outerCol, coreCol);                // F
    if (mask & 0x40) drawHorizSeg(hSegX, y + halfH - t / 2, hSegLen, t, outerCol, coreCol); // G
}

void drawColon(int16_t x, int16_t y, int16_t h, int16_t dotSize, uint16_t outerCol, uint16_t coreCol) {
    int16_t topY = y + (h * 30) / 100 - dotSize / 2;
    int16_t botY = y + (h * 70) / 100 - dotSize / 2;

    tft.fillRect(x, topY, dotSize, dotSize, outerCol);
    tft.fillRect(x, botY, dotSize, dotSize, outerCol);
    if (dotSize >= 6) {
        tft.fillRect(x + 1, topY + 1, dotSize - 2, dotSize - 2, coreCol);
        tft.fillRect(x + 1, botY + 1, dotSize - 2, dotSize - 2, coreCol);
    }
}

void drawTopHeaderBar() {
    tft.fillRect(0, 0, 320, 60, COL_BLACK);

    // Sharp-edged rectangular header bar (no rounded corners, no icon)
    constexpr int16_t px = 6;
    constexpr int16_t py = 8;
    constexpr int16_t pw = 308;
    constexpr int16_t ph = 44;
    tft.fillRect(px, py, pw, ph, COL_PILL_BG);
    tft.drawRect(px, py, pw, ph, COL_PILL_BORDER);

    // Minimal sans-serif labels ("Counter" | "Now Serving")
    tft.setFreeFont(&FreeSans12pt7b);
    tft.setTextColor(COL_HDR_TEXT, COL_PILL_BG);
    tft.setTextDatum(MC_DATUM);
    tft.drawString("Counter", 83, 29);

    // Sharp vertical separator bar
    tft.drawFastVLine(160, 15, 30, COL_HDR_DIV);

    // Right section: "Now Serving"
    tft.drawString("Now Serving", 237, 29);
    tft.setFreeFont(nullptr);
}

String formatTokenForBoard(const String& rawTok) {
    String tok = rawTok;
    tok.trim();
    tok.toUpperCase();
    if (tok.isEmpty() || tok == "---" || tok == "----") {
        return "----";
    }

    // Pure numeric token -> always pad to 4 digits (e.g. "1" / "001" -> "0001")
    bool allDigits = true;
    for (size_t i = 0; i < tok.length(); ++i) {
        if (!isDigit(tok[i])) {
            allDigits = false;
            break;
        }
    }
    if (allDigits) {
        while (tok.length() < 4) {
            tok = "0" + tok;
        }
        return tok;
    }

    // Single-letter prefix + digits (e.g. "A1" -> "A001") -> 4-character token
    if (tok.length() >= 2 && isAlpha(tok[0])) {
        bool restDigits = true;
        for (size_t i = 1; i < tok.length(); ++i) {
            if (!isDigit(tok[i])) {
                restDigits = false;
                break;
            }
        }
        if (restDigits) {
            String digits = tok.substring(1);
            while (digits.length() < 3) {
                digits = "0" + digits;
            }
            return tok.substring(0, 1) + digits;
        }
    }

    return tok;
}

void renderMainTokenBoard(const String& displayLine, bool flash) {
    tft.fillRect(0, 60, 320, 180, COL_BLACK);

    // Sharp outer frame matching the sharp header board
    tft.drawRect(6, 56, 308, 178, COL_DIVIDER);

    String line = displayLine;
    line.trim();
    line.toUpperCase();
    if (line.isEmpty()) line = "C1: ----";

    // Compute per-character advance for clean 4-digit sizing up to 304px width
    int16_t digitW   = 41;
    int16_t digitH   = 132;
    int16_t segT     = 10;
    int16_t charGap  = 6;
    int16_t colonW   = 10;
    int16_t spaceW   = 8;

    auto measureLine = [&](int16_t dw, int16_t cw, int16_t sw, int16_t gap) -> int16_t {
        int16_t total = 0;
        for (size_t i = 0; i < line.length(); ++i) {
            char ch = line[i];
            if (ch == ':')      total += cw;
            else if (ch == ' ') total += sw;
            else                total += dw;
            if (i + 1 < line.length()) {
                if (line[i + 1] == ':') total += 4;
                else if (ch == ' ')     total += 0;
                else                    total += gap;
            }
        }
        return total;
    };

    int16_t totalW = measureLine(digitW, colonW, spaceW, charGap);
    if (totalW > 300) {
        digitW = 35; digitH = 114; segT = 8; charGap = 5; colonW = 8; spaceW = 6;
        totalW = measureLine(digitW, colonW, spaceW, charGap);
    }
    if (totalW > 302) {
        digitW = 30; digitH = 100; segT = 7; charGap = 4; colonW = 7; spaceW = 5;
        totalW = measureLine(digitW, colonW, spaceW, charGap);
    }

    int16_t curX   = (320 - totalW) / 2;
    int16_t startY = 60 + (170 - digitH) / 2;

    uint16_t outerCol = flash ? COL_FLASH_OUTER : COL_SEG_OUTER;
    uint16_t coreCol  = flash ? COL_FLASH_CORE  : COL_SEG_CORE;

    for (size_t i = 0; i < line.length(); ++i) {
        char ch = line[i];
        if (ch == ':') {
            drawColon(curX, startY, digitH, colonW, outerCol, coreCol);
            curX += colonW;
        } else if (ch == ' ') {
            curX += spaceW;
        } else {
            drawSevenSegChar(curX, startY, digitW, digitH, segT, ch, outerCol, coreCol);
            curX += digitW;
        }

        if (i + 1 < line.length()) {
            if (line[i + 1] == ':') curX += 4;
            else if (ch != ' ')     curX += charGap;
        }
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
    String tok, ctrNum;
    bool cliOk = false, authLock = false, busy = false, flash = false;

    if (xSemaphoreTake(mutex_, pdMS_TO_TICKS(50)) == pdTRUE) {
        tok      = token_;
        ctrNum   = counterNum_;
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
        lastHeaderDrawn = false;
        lastFlashDrawn  = false;
        lastDotCol      = 0xFFFF;
        uiInitialized_  = true;
    }

    if (!lastHeaderDrawn) {
        drawTopHeaderBar();
        lastHeaderDrawn = true;
    }

    // Main 7-Segment LED Board: always 4-digit formatted (e.g. "C1: 0001" / "C1: A012" / "C1: ----")
    String mainLine = "C" + ctrNum + ": " + formatTokenForBoard(tok);
    if (mainLine != lastMainDrawn || flash != lastFlashDrawn) {
        renderMainTokenBoard(mainLine, flash);
        lastMainDrawn  = mainLine;
        lastFlashDrawn = flash;
        lastDotCol     = 0xFFFF; // Redraw tiny corner dot if cleared
    }

    // Tiny discrete 2px status indicator in bottom-right corner
    uint16_t dotCol = authLock ? COL_DOT_ERR : (busy ? COL_DOT_AUDIO : (cliOk ? COL_DOT_ONLINE : COL_DOT_WAIT));
    if (dotCol != lastDotCol) {
        tft.fillCircle(314, 236, 2, dotCol);
        lastDotCol = dotCol;
    }
}

void CydDisplay::showBootInfoScreen(const BootDisplayInfo& info) {
    uiInitialized_ = false;
    tft.setFreeFont(nullptr);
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
    tft.setFreeFont(nullptr);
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
