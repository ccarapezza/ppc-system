#ifndef PPC_OTA_DDI_PARSER_H
#define PPC_OTA_DDI_PARSER_H

// Interpreta las respuestas del API DDI de hawkBit.
// Sólo depende de ArduinoJson: se prueba en la PC (pio test -e native).
#include <ArduinoJson.h>
#include <string>

// Tamaño máximo de un firmware. ESP8266: 1 MB (el lugar de la copia de
// respaldo). ESP32: cota amplia; el lugar real lo controla la partición.
#ifndef PPC_OTA_MAX_SIZE
#if defined(ESP32)
#define PPC_OTA_MAX_SIZE (4UL * 1024 * 1024)
#else
#define PPC_OTA_MAX_SIZE (1024UL * 1024)
#endif
#endif

namespace ota {

// Los enlaces llegan absolutos. Se usa sólo el camino y se le pega a la
// dirección ya configurada: así la credencial nunca sale hacia otro servidor,
// aunque la respuesta diga otra cosa.
inline std::string hrefPath(const char* href) {
    if (!href) return "";
    std::string s(href);
    size_t scheme = s.find("://");
    if (scheme != std::string::npos) {
        size_t slash = s.find('/', scheme + 3);
        if (slash == std::string::npos) return "";
        s = s.substr(slash);
    }
    if (s.empty() || s[0] != '/' || s.compare(0, 2, "//") == 0) return "";
    for (char c : s) {
        if (c <= ' ' || c == 0x7f) return "";  // nada que pueda cortar la cabecera HTTP
    }
    return s;
}

// "HH:MM:SS" a segundos; 0 si no se entiende
inline uint32_t parseSleep(const char* s) {
    unsigned h, m, sec;
    char extra;
    if (!s || sscanf(s, "%u:%u:%u%c", &h, &m, &sec, &extra) != 3 || h > 999 || m > 59 || sec > 59) return 0;
    return h * 3600UL + m * 60UL + sec;
}

struct PollInfo {
    uint32_t sleepS = 0;
    std::string deployment;   // hay una actualización
    std::string configData;   // pide los datos de la placa
    std::string cancel;       // cancelaron una actualización
};

inline bool parsePoll(const char* json, PollInfo& out) {
    JsonDocument doc;
    if (deserializeJson(doc, json) != DeserializationError::Ok) return false;
    out.sleepS = parseSleep(doc["config"]["polling"]["sleep"]);
    out.deployment = hrefPath(doc["_links"]["deploymentBase"]["href"]);
    out.configData = hrefPath(doc["_links"]["configData"]["href"]);
    out.cancel = hrefPath(doc["_links"]["cancelAction"]["href"]);
    return true;
}

struct Deployment {
    std::string action;
    std::string path;
    uint32_t size = 0;
    bool allowed = false;     // falso: hay que esperar (ventana de mantenimiento, omitir)
};

// Devuelve nullptr si está todo bien, o el motivo por el que no se puede usar
inline const char* parseDeployment(const char* json, Deployment& out) {
    JsonDocument doc;
    if (deserializeJson(doc, json) != DeserializationError::Ok) return "respuesta ilegible";
    out.action = doc["id"] | "";
    if (out.action.empty() || out.action.find_first_not_of("0123456789") != std::string::npos) return "accion sin id";

    JsonObject dep = doc["deployment"];
    const char* download = dep["download"] | "";
    const char* update = dep["update"] | "";
    const char* window = dep["maintenanceWindow"] | "available";
    out.allowed = strcmp(download, "skip") != 0 && strcmp(update, "skip") != 0 && strcmp(window, "available") == 0;

    JsonArray chunks = dep["chunks"];
    if (chunks.size() != 1) return "tiene que traer un solo modulo";
    JsonArray artifacts = chunks[0]["artifacts"];
    if (artifacts.size() != 1) return "tiene que traer un solo archivo";
    JsonObject art = artifacts[0];
    out.size = art["size"] | 0UL;
    const char* href = art["_links"]["download"]["href"];
    if (!href) href = art["_links"]["download-http"]["href"];
    out.path = hrefPath(href);
    if (out.path.empty()) return "sin enlace de descarga";
    if (out.size < 1024 || out.size > PPC_OTA_MAX_SIZE) return "tamano fuera de rango";
    return nullptr;
}

}  // namespace ota

#endif
