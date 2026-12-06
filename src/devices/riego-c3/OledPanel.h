#ifndef PPC_OLED_PANEL_H
#define PPC_OLED_PANEL_H

#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <WiFi.h>
#include <Wire.h>
#include "Clock.h"
#include "DigitalOutput.h"
#include "IrrigationModule.h"
#include "Log.h"
#include "MqttClient.h"
#include "Platform.h"
#include "core/TempService.h"
#include "core/ThmService.h"
#include "ota/FirmwareInfo.h"

// Alto de la pantalla en puntos: 64 (la de 0,96") o 32 (la de 0,91", más
// finita). El chip no lo informa: con el valor equivocado se ve aplastada.
#ifndef PPC_OLED_HEIGHT
#define PPC_OLED_HEIGHT 64
#endif

// Pantalla OLED SSD1306 de 128x64 o 128x32 en el I²C de la placa (J7, a 3,3 V).
// Es opcional: si no contesta en 0x3C ni en 0x3D no se usa, y se la vuelve a
// buscar cada tanto por si se enchufa después.
//
// Como no entra todo junto, rota entre seis pantallas, sin animación:
// ambiente (DHT22), VPD, sonda (DS18B20), salidas, red y placa. Arriba siempre
// van la hora y el nombre de la pantalla. Si cambia una salida, salta a
// "Salidas". En la de 32 puntos entra un renglón grande por pantalla: las
// salidas van como cuatro recuadros numerados y la etapa del VPD pasa al título.
//
// "Red" y "Placa" son para diagnosticar sin la PC: la señal del Wi-Fi, si llegó
// a la nube, por qué arrancó la placa y cuántas veces desde que se enchufó.
//
// Mientras hay un riego en curso deja el carrusel y muestra el riego: cuánto
// falta y cuánto lleva regado por planta.
class OledPanel {
public:
    // labels: nombre corto de cada salida (hasta 4 se ven), en el orden del timer
    void begin(Log& log, MqttClient& mqtt, const char* const* labels) {
        _log = &log;
        _mqtt = &mqtt;
        _labels = labels;
        find();
    }

    void loop(const ThmService& thm, const TempService& probe, DigitalOutput** outputs, int count,
              IrrigationModule* irrigation = nullptr) {
        uint32_t now = millis();
        if (!_present) {
            if (now - _lastSearch >= SEARCH_MS) find();
            return;
        }
        if (irrigation && irrigation->active()) {
            if (now - _lastDraw < DRAW_MS && _watering) return;
            _watering = true;
            _lastDraw = now;
            _display.clearDisplay();
            watering(irrigation->status());
            show();
            return;
        }
        if (_watering) {  // terminó: de vuelta al carrusel, desde las salidas
            _watering = false;
            _page = OUTPUTS;
            _pageSince = now;
            _lastStates = UNKNOWN;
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
            case NETWORK: network(); break;
            default:      board(); break;
        }
        show();
    }

private:
    void show() {
        _display.display();
        // Si se desenchufó, se la vuelve a buscar (y a configurar) al reconectarla
        Wire.beginTransmission(_address);
        if (Wire.endTransmission() != 0) _present = false;
    }

    // Riego en curso: lo que falta, en grande, y lo regado sobre lo pedido
    void watering(const IrrigationStatus& s) {
        RtcDateTime t = Clock::getInstance().getCurrentDateTime();
        _display.setTextSize(1);
        _display.setCursor(0, 0);
        _display.printf("%02u:%02u", t.Hour(), t.Minute());
        char title[20];
        snprintf(title, sizeof(title), "Regando canal %d", s.channel + 1);
        right(title, 128, 0, 1);
        char left[8];
        snprintf(left, sizeof(left), "%02u:%02u", (unsigned)(s.remaining / 60), (unsigned)(s.remaining % 60));
        unsigned done = (unsigned)(irrigation::Dosing::mlForSeconds(s.elapsed, s.config.lph) + 0.5f);
        unsigned goal = (unsigned)(irrigation::Dosing::mlForSeconds(s.total, s.config.lph) + 0.5f);
        if (SMALL) {
            _display.setTextSize(2);
            _display.setCursor(0, 14);
            _display.print(left);
            _display.setTextSize(1);
            _display.setCursor(68, 12);
            _display.printf("%u mL", done);
            _display.setCursor(68, 22);
            _display.printf("de %u", goal);
            return;
        }
        _display.drawFastHLine(0, 10, 128, SSD1306_WHITE);
        _display.setTextSize(3);
        _display.setCursor(0, 15);
        _display.print(left);
        _display.setTextSize(1);
        _display.setCursor(0, 42);
        _display.printf("%u de %u mL por planta", done, goal);
        // Barra de avance
        _display.drawRect(0, 54, 128, 9, SSD1306_WHITE);
        if (s.total) _display.fillRect(2, 56, (int)(124UL * s.elapsed / s.total), 5, SSD1306_WHITE);
    }

    enum Page : uint8_t { AMBIENT, VPD, PROBE, OUTPUTS, NETWORK, BOARD, PAGES };
    static const uint32_t SEARCH_MS = 10000;
    static const uint32_t DRAW_MS = 1000;
    static const uint32_t PAGE_MS = 4000;
    static const uint8_t UNKNOWN = 0xFF;
    static const char DEGREE = (char)248;  // "°" en la tabla de la pantalla
    static const char ENYE = (char)164;    // "ñ"
    static const bool SMALL = PPC_OLED_HEIGHT < 64;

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
        static const char* const TITLES[PAGES] = {"Ambiente", "VPD", "Sonda", "Salidas", "Red", "Placa"};
        RtcDateTime t = Clock::getInstance().getCurrentDateTime();
        _display.setTextSize(1);
        _display.setCursor(0, 0);
        _display.printf("%02u:%02u", t.Hour(), t.Minute());
        right(TITLES[_page], 128, 0, 1);
        if (SMALL) return;  // sin lugar para la raya ni los puntos
        _display.drawFastHLine(0, 10, 128, SSD1306_WHITE);
        // Puntos: en qué pantalla de la vuelta está
        for (int i = 0; i < PAGES; i++) {
            int x = 46 + i * 6;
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
        _display.setCursor(0, SMALL ? 14 : 20);
        _display.print("Sin dato");
        if (SMALL) return;
        _display.setTextSize(1);
        _display.setCursor(0, 46);
        _display.print(what);
    }

    void ambient(const ThmService& thm) {
        if (!thm.sensorOk()) return missing("Revisar el DHT22");
        char number[12];
        char unit[3] = {DEGREE, 'C', 0};
        if (SMALL) {
            _display.setTextSize(2);
            _display.setCursor(0, 14);
            _display.printf("%.1f%s %.0f%%", thm.temperature(), unit, thm.humidity());
            return;
        }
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
        if (SMALL) {
            static const char* const SHORT[] = {"muy bajo", "esquejes", "vege", "flora ini.", "flora", "muy alto"};
            char title[20];  // la etapa va al lado del título
            snprintf(title, sizeof(title), "VPD %s", SHORT[(int)thm.vpdStage()]);
            right(title, 128, 0, 1);
            _display.setTextSize(2);
            _display.setCursor(0, 14);
            _display.printf("%.2f kPa", thm.vpd());
            return;
        }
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
        if (SMALL) {
            _display.setTextSize(2);
            _display.setCursor(0, 14);
            _display.printf("%.1f%s", probe.temperature(), unit);
            return;
        }
        snprintf(number, sizeof(number), "%.1f", probe.temperature());
        big(number, unit, 15);
        _display.setTextSize(1);
        _display.setCursor(0, 50);
        _display.print("Temp. de la sonda");
    }

    void outputsPage(uint8_t states, int count) {
        if (SMALL) {
            // Cuatro recuadros con el número: lleno = encendida
            _display.setTextSize(2);
            for (int i = 0; i < count && i < 4; i++) {
                int x = i * 32 + 1;
                bool on = states & (1 << i);
                if (on) _display.fillRoundRect(x, 11, 30, 21, 3, SSD1306_WHITE);
                else _display.drawRoundRect(x, 11, 30, 21, 3, SSD1306_WHITE);
                _display.setTextColor(on ? SSD1306_BLACK : SSD1306_WHITE);
                _display.setCursor(x + 10, 14);
                _display.print(i + 1);
            }
            _display.setTextColor(SSD1306_WHITE);
            return;
        }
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

    // Renglones de texto chico debajo del encabezado: 4 en la pantalla de 64
    // puntos y 3, pegados, en la de 32
    void row(int n) {
        _display.setTextSize(1);
        _display.setCursor(0, SMALL ? 9 + n * 8 : 14 + n * 12);
    }

    static const char* signalWord(int rssi) {
        if (rssi >= -67) return "buena";
        if (rssi >= -78) return "regular";
        if (rssi >= -86) return "baja";
        return "mala";
    }

    void network() {
        bool wifi = WiFi.status() == WL_CONNECTED;
        int n = 0;
        if (!SMALL) {
            row(n++);
            if (wifi) _display.printf("Wi-Fi %s", WiFi.SSID().c_str());
            else _display.print("Wi-Fi sin conectar");
        }
        row(n++);
        if (wifi) _display.print(WiFi.localIP().toString());
        else if (WiFi.getMode() & WIFI_AP) _display.printf(SMALL ? "%s" : "Red %s", WiFi.softAPSSID().c_str());
        else _display.print("Wi-Fi sin conectar");
        row(n++);
        if (wifi) {
            int rssi = WiFi.RSSI();
            _display.printf("Se%cal %d dBm (%s)", ENYE, rssi, signalWord(rssi));
        } else {
            _display.printf("Se%cal: sin Wi-Fi", ENYE);
        }
        row(n++);
        _display.printf("Nube %s", _mqtt->isConnected() ? "conectada" : "sin conectar");
    }

    // Tiempo encendida, corto: tiene que entrar en un renglón de 21 letras
    static void since(char* out, size_t size, uint32_t seconds) {
        if (seconds < 60) snprintf(out, size, "%us", (unsigned)seconds);
        else if (seconds < 3600) snprintf(out, size, "%um", (unsigned)(seconds / 60));
        else if (seconds < 86400) snprintf(out, size, "%uh", (unsigned)(seconds / 3600));
        else snprintf(out, size, "%ud", (unsigned)(seconds / 86400));
    }

    // Si la placa se reinicia sola, acá se ve: el número de arranque sube, el
    // tiempo encendida vuelve a cero y el motivo dice si es la fuente ("caida
    // de tension") o el programa ("error", "cuelgue").
    void board() {
        char up[8];
        since(up, sizeof(up), millis() / 1000);
        int n = 0;
        if (SMALL) {
            // La versión va en el título, que el renglón hace falta
            _display.fillRect(90, 0, 38, 8, SSD1306_BLACK);
            char title[20];
            snprintf(title, sizeof(title), "Placa %s", ota::runningFirmware().version);
            right(title, 128, 0, 1);
        } else {
            row(n++);
            _display.printf("Firmware %s", ota::runningFirmware().version);
        }
        row(n++);
        _display.printf("Arranque %u hace %s", (unsigned)ppcBootCount(), up);
        row(n++);
        _display.printf("por %s", ppcResetReason());
        row(n++);
        // Viene de reinicios que nadie pidió: arrancó sin red propia y esperando
        if (ppcUnexpectedStreak()) _display.printf("Cuidando consumo (%u)", (unsigned)ppcUnexpectedStreak());
        else _display.printf("Caidas de Wi-Fi: %u", (unsigned)ppcWifiDrops);
    }

    Adafruit_SSD1306 _display{128, PPC_OLED_HEIGHT, &Wire, -1};
    Log* _log = nullptr;
    MqttClient* _mqtt = nullptr;
    const char* const* _labels = nullptr;
    bool _present = false;
    bool _reported = false;
    uint8_t _address = 0x3C;
    uint8_t _page = AMBIENT;
    uint8_t _lastStates = UNKNOWN;
    bool _watering = false;
    uint32_t _pageSince = 0;
    uint32_t _lastSearch = 0;
    uint32_t _lastDraw = 0;
};

#endif
