#ifndef PPC_OTA_DDI_CLIENT_H
#define PPC_OTA_DDI_CLIENT_H

#include <Arduino.h>
#if defined(ESP32)
#include <HTTPClient.h>
#else
#include <ESP8266HTTPClient.h>
#endif
#include <WiFiClientSecure.h>
#include <functional>
#include "OtaStore.h"

namespace ota {

// Conexión HTTPS con hawkBit (API DDI). Se crea para cada tanda de pedidos y
// se destruye enseguida: mientras vive ocupa unos 15 KB de RAM.
class DdiClient {
public:
    DdiClient(const OtaConfig& config, const String& controllerId);

    // Código HTTP, o negativo si no se pudo conectar
    int get(const String& path, String& body);
    int send(const char* method, const String& path, const String& json);

    // Baja un archivo. El receptor devuelve false para cortar. 0 = completo.
    using Receiver = std::function<bool(uint8_t* data, size_t len, bool last)>;
    int download(const String& path, uint32_t expectedSize, const Receiver& receiver);

    String rootPath() const { return "/DEFAULT/controller/v1/" + _controllerId; }
    String lastError();

private:
    bool begin(const String& path);

#if defined(ESP32)
    WiFiClientSecure _client;
#else
    BearSSL::WiFiClientSecure _client;
#endif
    HTTPClient _http;
    String _controllerId;
    String _token;
    String _host;
    uint16_t _port = 443;
};

}  // namespace ota

#endif
