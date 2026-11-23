#include "DeviceConfig.h"
#include <LittleFS.h>

static const char* const FILE_PATH = "/device.json";
static const char* const TMP_PATH = "/device.json.tmp";

bool DeviceConfig::load(Provisioning& out) {
    File f = LittleFS.open(FILE_PATH, "r");
    if (!f || f.size() > 600) return false;
    String json = f.readString();
    f.close();
    return provisioning::parse(json.c_str(), out) == nullptr;
}

bool DeviceConfig::save(const Provisioning& config) {
    JsonDocument doc;
    provisioning::serialize(config, doc);
    File f = LittleFS.open(TMP_PATH, "w");
    if (!f) return false;
    size_t written = serializeJson(doc, f);
    f.close();
    // Escribe aparte y renombra: un corte de luz no deja la placa sin credencial
    if (written == 0 || written != measureJson(doc)) { LittleFS.remove(TMP_PATH); return false; }
    if (!LittleFS.rename(TMP_PATH, FILE_PATH)) return false;
    LittleFS.remove("/ota.json");  // formato anterior
    return true;
}

bool DeviceConfig::handleSerial(const String& deviceId, Provisioning& out) {
    static String line;
    bool updated = false;
    while (Serial.available()) {
        char c = (char)Serial.read();
        if (c != '\n') {
            if (line.length() < 512) line += c;
            continue;
        }
        line.trim();
        if (line == F("ppc-id")) {
            Serial.printf_P(PSTR("ppc-id %s\n"), deviceId.c_str());
        } else if (line.startsWith(F("ppc-provision "))) {
            Provisioning config;
            const char* problem = provisioning::parse(line.c_str() + 14, config);
            if (!problem && !save(config)) problem = "no se pudo guardar";
            if (problem) {
                Serial.printf_P(PSTR("ppc-provision error %s\n"), problem);
            } else {
                out = config;
                updated = true;
                Serial.printf_P(PSTR("ppc-provision ok %s\n"), deviceId.c_str());
            }
        }
        line = "";
    }
    return updated;
}
