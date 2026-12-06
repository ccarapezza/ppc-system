#include "IrrigationLogStorage.h"
#include <ArduinoJson.h>
#include <LittleFS.h>
#include "core/JournalJson.h"

static const char* const FILE_PATH = "/irrigation-log.json";
static const char* const TMP_PATH = "/irrigation-log.json.tmp";
static const size_t MAX_FILE_BYTES = 4096;

bool IrrigationLogStorage::load(irrigation::Journal& out) {
    File f = LittleFS.open(FILE_PATH, "r");
    if (!f || f.size() > MAX_FILE_BYTES) return false;
    JsonDocument doc;
    bool ok = deserializeJson(doc, f) == DeserializationError::Ok;
    f.close();
    return ok && irrigation::journalFromJson(doc, out);
}

// Escribe aparte y renombra: un corte de luz no deja el archivo a medias
bool IrrigationLogStorage::save(const irrigation::Journal& journal) {
    JsonDocument doc;
    irrigation::journalToJson(doc, journal);
    File f = LittleFS.open(TMP_PATH, "w");
    if (!f) return false;
    size_t written = serializeJson(doc, f);
    f.close();
    if (written == 0 || written != measureJson(doc)) { LittleFS.remove(TMP_PATH); return false; }
    return LittleFS.rename(TMP_PATH, FILE_PATH);
}
