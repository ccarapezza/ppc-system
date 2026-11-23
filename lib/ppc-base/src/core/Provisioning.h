#ifndef PPC_PROVISIONING_H
#define PPC_PROVISIONING_H

// Lo que se graba en cada placa al fabricarla: a qué servidores se conecta y
// con qué credenciales. Sólo depende de ArduinoJson: pio test -e native.
#include <ArduinoJson.h>
#include <string.h>
#include <string>

struct Provisioning {
    std::string mqttHost;
    uint16_t mqttPort = 0;
    std::string mqttKey;   // clave MQTT de esta placa (usuario: su MAC)
    std::string otaUrl;    // opcional: https://host:puerto
    std::string otaToken;

    bool hasMqtt() const { return !mqttHost.empty() && mqttPort != 0 && !mqttKey.empty(); }
    bool hasOta() const { return !otaUrl.empty() && !otaToken.empty(); }
};

namespace provisioning {

inline bool isToken(const std::string& s, size_t min, size_t max) {
    if (s.size() < min || s.size() > max) return false;
    for (char c : s) {
        if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '-' || c == '_')) return false;
    }
    return true;
}

inline bool isHost(const std::string& s) {
    if (s.empty() || s.size() > 100 || s[0] == '.' || s[0] == '-') return false;
    for (char c : s) {
        if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '-' || c == '.')) return false;
    }
    return true;
}

// "host:puerto"
inline bool parseHostPort(const std::string& s, std::string& host, uint16_t& port) {
    size_t colon = s.find(':');
    if (colon == std::string::npos || colon != s.rfind(':')) return false;
    std::string digits = s.substr(colon + 1);
    if (digits.empty() || digits.size() > 5 || digits.find_first_not_of("0123456789") != std::string::npos) return false;
    uint32_t value = 0;
    for (char c : digits) value = value * 10 + (uint32_t)(c - '0');
    host = s.substr(0, colon);
    if (value == 0 || value > 65535 || !isHost(host)) return false;
    port = (uint16_t)value;
    return true;
}

// {"mqtt":"host:8883","key":"...","ota":"https://host:8443","token":"..."}
// Devuelve nullptr si es válido, o el motivo
inline const char* parse(const char* json, Provisioning& out) {
    JsonDocument doc;
    if (deserializeJson(doc, json) != DeserializationError::Ok || !doc.is<JsonObject>()) return "json invalido";
    Provisioning p;
    if (!parseHostPort(doc["mqtt"] | "", p.mqttHost, p.mqttPort)) return "servidor mqtt invalido";
    p.mqttKey = doc["key"] | "";
    if (!isToken(p.mqttKey, 32, 64)) return "clave mqtt invalida";
    p.otaUrl = doc["ota"] | "";
    p.otaToken = doc["token"] | "";
    if (!p.otaUrl.empty() || !p.otaToken.empty()) {
        std::string host;
        uint16_t port;
        if (p.otaUrl.compare(0, 8, "https://") != 0 || !parseHostPort(p.otaUrl.substr(8), host, port)) return "servidor ota invalido";
        if (!isToken(p.otaToken, 16, 64)) return "credencial ota invalida";
    }
    out = p;
    return nullptr;
}

inline void serialize(const Provisioning& p, JsonDocument& doc) {
    doc["mqtt"] = p.mqttHost + ":" + std::to_string(p.mqttPort);
    doc["key"] = p.mqttKey;
    if (p.hasOta()) {
        doc["ota"] = p.otaUrl;
        doc["token"] = p.otaToken;
    }
}

}  // namespace provisioning

#endif
