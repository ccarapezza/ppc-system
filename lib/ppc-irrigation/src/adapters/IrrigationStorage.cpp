#include "IrrigationStorage.h"
#include <ArduinoJson.h>
#include <LittleFS.h>

static const char* const FILE_PATH = "/irrigation.json";
static const char* const TMP_PATH = "/irrigation.json.tmp";

bool IrrigationStorage::load(irrigation::Config& out) {
    File f = LittleFS.open(FILE_PATH, "r");
    if (!f || f.size() > 256) return false;
    JsonDocument doc;
    bool ok = deserializeJson(doc, f) == DeserializationError::Ok;
    f.close();
    if (!ok) return false;
    out.lph = doc["lph"] | out.lph;
    out.drippers = doc["drippers"] | out.drippers;
    return true;
}

// Escribe aparte y renombra: un corte de luz no deja el archivo a medias
bool IrrigationStorage::save(const irrigation::Config& config) {
    JsonDocument doc;
    doc["lph"] = config.lph;
    doc["drippers"] = config.drippers;
    File f = LittleFS.open(TMP_PATH, "w");
    if (!f) return false;
    size_t written = serializeJson(doc, f);
    f.close();
    if (written == 0 || written != measureJson(doc)) { LittleFS.remove(TMP_PATH); return false; }
    return LittleFS.rename(TMP_PATH, FILE_PATH);
}
