#include "OtaStore.h"
#include <ArduinoJson.h>
#include <LittleFS.h>

namespace ota {

static const char* const STATE_FILE = "/ota_state.json";
static const uint32_t RTC_OFFSET = 64;  // los primeros 32 bloques los usa el cargador
static const uint32_t RTC_MAGIC = 0x0A7AB007;

struct RtcBoots { uint32_t magic; uint32_t count; uint32_t check; };

// Escribe aparte y renombra: un corte de luz no deja el archivo a medias
static bool writeAtomically(const char* path, const JsonDocument& doc) {
    String tmp = String(path) + ".tmp";
    File f = LittleFS.open(tmp, "w");
    if (!f) return false;
    size_t expected = measureJson(doc);
    size_t written = serializeJson(doc, f);
    f.close();
    if (written != expected || written == 0) { LittleFS.remove(tmp); return false; }
    return LittleFS.rename(tmp, path);
}

static bool readJson(const char* path, JsonDocument& doc) {
    File f = LittleFS.open(path, "r");
    if (!f || f.size() > 1024) return false;
    bool ok = deserializeJson(doc, f) == DeserializationError::Ok;
    f.close();
    return ok;
}

bool OtaStore::loadState(OtaState& out) {
    JsonDocument doc;
    if (!readJson(STATE_FILE, doc)) return false;
    int status = doc["status"] | 0;
    if (status < 0 || status > 3) return false;
    out.status = (OtaStatus)status;
    out.action = doc["action"] | "";
    out.from = doc["from"] | "";
    out.to = doc["to"] | "";
    out.reason = doc["reason"] | "";
    out.backupSize = doc["bsize"] | 0UL;
    out.backupMd5 = doc["bmd5"] | "";
    return true;
}

bool OtaStore::saveState(const OtaState& state) {
    JsonDocument doc;
    doc["status"] = (int)state.status;
    doc["action"] = state.action;
    doc["from"] = state.from;
    doc["to"] = state.to;
    doc["reason"] = state.reason;
    doc["bsize"] = state.backupSize;
    doc["bmd5"] = state.backupMd5;
    return writeAtomically(STATE_FILE, doc);
}

void OtaStore::clearState() { LittleFS.remove(STATE_FILE); }

#if defined(ESP32)
// Memoria que el ESP32 no borra al reiniciarse (sí al cortar la luz)
static RTC_NOINIT_ATTR RtcBoots rtcBoots;

uint8_t OtaStore::countBoot() {
    bool known = rtcBoots.magic == RTC_MAGIC && rtcBoots.check == (rtcBoots.magic ^ rtcBoots.count);
    uint32_t count = known ? rtcBoots.count + 1 : 1;
    if (count > 255) count = 255;
    rtcBoots = {RTC_MAGIC, count, RTC_MAGIC ^ count};
    return (uint8_t)count;
}

void OtaStore::resetBootCount() { rtcBoots = {RTC_MAGIC, 0, RTC_MAGIC}; }
#else
uint8_t OtaStore::countBoot() {
    RtcBoots rtc{};
    ESP.rtcUserMemoryRead(RTC_OFFSET, reinterpret_cast<uint32_t*>(&rtc), sizeof(rtc));
    bool known = rtc.magic == RTC_MAGIC && rtc.check == (rtc.magic ^ rtc.count);
    uint32_t count = known ? rtc.count + 1 : 1;
    if (count > 255) count = 255;
    rtc = {RTC_MAGIC, count, RTC_MAGIC ^ count};
    ESP.rtcUserMemoryWrite(RTC_OFFSET, reinterpret_cast<uint32_t*>(&rtc), sizeof(rtc));
    return (uint8_t)count;
}

void OtaStore::resetBootCount() {
    RtcBoots rtc = {RTC_MAGIC, 0, RTC_MAGIC};
    ESP.rtcUserMemoryWrite(RTC_OFFSET, reinterpret_cast<uint32_t*>(&rtc), sizeof(rtc));
}

#endif

}  // namespace ota
