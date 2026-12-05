#ifndef PPC_OLED_PANEL_H
#define PPC_OLED_PANEL_H

#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <WiFi.h>
#include <Wire.h>
#include "Clock.h"
#include "DigitalOutput.h"
#include "Log.h"
#include "MqttClient.h"
#include "core/TempService.h"
#include "core/ThmService.h"
#include "ota/FirmwareInfo.h"

// Pantalla OLED de 0,96" (SSD1306, 128x64) en el I²C de la placa (J7, a 3,3 V).
// Es opcional: si no contesta en 0x3C ni en 0x3D no se usa, y se la vuelve a
// buscar cada tanto por si se enchufa después.
//
// Como no entra todo junto, rota entre cinco pantallas, sin animación:
// ambiente (DHT22), VPD, sonda (DS18B20), salidas y red. Arriba siempre van la
// hora y el nombre de la pantalla. Si cambia una salida, salta a "Salidas".
class OledPanel {
public:
    // labels: nombre corto de cada salida (hasta 4 se ven), en el orden del timer
    void begin(Log& log, MqttClient& mqtt, const char* const* labels) {
        _log = &log;
        _mqtt = &mqtt;
        _labels = labels;
        find();
    }

    void loop(const ThmService& thm, const TempService& probe, DigitalOutput** outputs, int count) {
        uint32_t now = millis();
        if (!_present) {
            if (now - _lastSearch >= SEARCH_MS) find();
            return;
        }
        uint8_t states = 0;
        for (int i = 0; i < count && i < 8; i++) states |= outputs[i]->getState() << i;
        bool changed = states != _lastStates;
        if (changed && _lastStates != UNKNOWN) {
            _page = OUTPUTS;  // que se vea enseguida lo que se acaba de prender o apagar
            _pageSince = now;
        } else if (now - _pageSince >= PAGE_MS) {
            _page = (_page + 1) % PAGES;
            _pageSince = now;
            changed = true;
        }
        if (!changed && now - _lastDraw < DRAW_MS) return;
        _lastDraw = now;
        _lastStates = states;

        _display.clearDisplay();
        header();
        switch (_page) {
            case AMBIENT: ambient(thm); break;
            case VPD:     vpd(thm); break;
            case PROBE:   probeTemp(probe); break;
            case OUTPUTS: outputsPage(states, count); break;
            default:      network(); break;
        }
        _display.display();
        // Si se desenchufó, se la vuelve a buscar (y a configurar) al reconectarla
        Wire.beginTransmission(_address);
        if (Wire.endTransmission() != 0) _present = false;
    }

private:
    enum Page : uint8_t { AMBIENT, VPD, PROBE, OUTPUTS, NETWORK, PAGES };
    static const uint32_t SEARCH_MS = 10000;
    static const uint32_t DRAW_MS = 1000;
    static const uint32_t PAGE_MS = 4000;
    static const uint8_t UNKNOWN = 0xFF;
    static const char DEGREE = (char)248;  // "°" en la tabla de la pantalla

    void find() {
        _lastSearch = millis();
        for (uint8_t address : {0x3C, 0x3D}) {
            Wire.beginTransmission(address);
            if (Wire.endTransmission() != 0) continue;
            // false, false: sin pin de reset y sin volver a iniciar el I²C
            if (!_display.begin(SSD1306_SWITCHCAPVCC, address, false, false)) continue;
            _display.setTextColor(SSD1306_WHITE);
            _display.setTextWrap(false);
            _display.cp437(true);
            _present = true;
            _address = address;
            _pageSince = millis();
            _log->logf_P(LOG_INFO, PSTR("Pantalla OLED en 0x%02X"), address);
            return;
        }
        if (!_reported) {
            _reported = true;
            _log->logf_P(LOG_INFO, PSTR("Sin pantalla OLED (0x3C / 0x3D): sigo sin ella"));
        }
    }

    // Texto con el borde derecho en x
    void right(const char* text, int x, int y, uint8_t size) {
        _display.setTextSize(size);
        _display.setCursor(x - (int)strlen(text) * 6 * size, y);
        _display.print(text);
    }

    void header() {
        static const char* const TITLES[PAGES] = {"Ambiente", "VPD", "Sonda", "Salidas", "Red"};
        RtcDateTime t = Clock::getInstance().getCurrentDateTime();
        _display.setTextSize(1);
        _display.setCursor(0, 0);
        _display.printf("%02u:%02u", t.Hour(), t.Minute());
        right(TITLES[_page], 128, 0, 1);
        _display.drawFastHLine(0, 10, 128, SSD1306_WHITE);
        // Puntos: en qué pantalla de la vuelta está
        for (int i = 0; i < PAGES; i++) {
            int x = 52 + i * 6;
            if (i == _page) _display.fillRect(x, 2, 4, 4, SSD1306_WHITE);
            else _display.drawPixel(x + 1, 4, SSD1306_WHITE);
        }
    }

    // Número grande con su unidad al lado, más chica
    void big(const char* number, const char* unit, int y) {
        _display.setTextSize(3);
        _display.setCursor(0, y);
        _display.print(number);
        _display.setTextSize(2);
        _display.setCursor(_display.getCursorX() + 4, y + 7);
        _display.print(unit);
    }

    void missing(const char* what) {
        _display.setTextSize(2);
        _display.setCursor(0, 20);
        _display.print("Sin dato");
        _display.setTextSize(1);
        _display.setCursor(0, 46);
        _display.print(what);
    }

    void ambient(const ThmService& thm) {
        if (!thm.sensorOk()) return missing("Revisar el DHT22");
        char number[12];
        char unit[3] = {DEGREE, 'C', 0};
        snprintf(number, sizeof(number), "%.1f", thm.temperature());
        big(number, unit, 15);
        _display.setTextSize(2);
        _display.setCursor(0, 47);
        _display.printf("Hum %.0f%%", thm.humidity());
    }

    void vpd(const ThmService& thm) {
        if (!thm.sensorOk()) return missing("Revisar el DHT22");
        static const char* const STAGES[] = {"Muy bajo", "Esquejes y vege", "Vege avanzado",
                                             "Flora inicial", "Flora media / final", "Muy alto"};
        char number[12];
        snprintf(number, sizeof(number), "%.2f", thm.vpd());
        big(number, "kPa", 15);
        _display.setTextSize(1);
        _display.setCursor(0, 50);
        _display.print(STAGES[(int)thm.vpdStage()]);
    }

    void probeTemp(const TempService& probe) {
        if (!probe.sensorOk()) return missing("Revisar la sonda DS18B20");
        char number[12];
        char unit[3] = {DEGREE, 'C', 0};
        snprintf(number, sizeof(number), "%.1f", probe.temperature());
        big(number, unit, 15);
        _display.setTextSize(1);
        _display.setCursor(0, 50);
        _display.print("Temp. de la sonda");
    }

    void outputsPage(uint8_t states, int count) {
        _display.setTextSize(1);
        for (int i = 0; i < count && i < 4; i++) {
            int y = 14 + i * 13;
            bool on = states & (1 << i);
            _display.setCursor(0, y + 2);
            _display.printf("%d %s", i + 1, _labels ? _labels[i] : "Salida");
            // A la derecha: recuadro lleno = encendida
            if (on) _display.fillRoundRect(98, y, 30, 11, 2, SSD1306_WHITE);
            else _display.drawRoundRect(98, y, 30, 11, 2, SSD1306_WHITE);
            _display.setTextColor(on ? SSD1306_BLACK : SSD1306_WHITE);
            _display.setCursor(on ? 107 : 104, y + 2);
            _display.print(on ? "ON" : "OFF");
            _display.setTextColor(SSD1306_WHITE);
        }
    }

    void network() {
        _display.setTextSize(1);
        bool wifi = WiFi.status() == WL_CONNECTED;
        _display.setCursor(0, 14);
        if (wifi) _display.printf("Wi-Fi %s", WiFi.SSID().c_str());
        else _display.print("Wi-Fi sin conectar");
        _display.setCursor(0, 26);
        if (wifi) _display.print(WiFi.localIP().toString());
        else if (WiFi.getMode() & WIFI_AP) _display.printf("Red %s", WiFi.softAPSSID().c_str());
        _display.setCursor(0, 38);
        _display.printf("Nube %s", _mqtt->isConnected() ? "conectada" : "sin conectar");
        _display.setCursor(0, 50);
        _display.printf("Firmware %s", ota::runningFirmware().version);
    }

    Adafruit_SSD1306 _display{128, 64, &Wire, -1};
    Log* _log = nullptr;
    MqttClient* _mqtt = nullptr;
    const char* const* _labels = nullptr;
    bool _present = false;
    bool _reported = false;
    uint8_t _address = 0x3C;
    uint8_t _page = AMBIENT;
    uint8_t _lastStates = UNKNOWN;
    uint32_t _pageSince = 0;
    uint32_t _lastSearch = 0;
    uint32_t _lastDraw = 0;
};

#endif
