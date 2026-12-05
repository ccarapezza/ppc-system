#include "DdiClient.h"
#include "../TlsTrust.h"
#include <memory>

namespace ota {

DdiClient::DdiClient(const OtaConfig& config, const String& controllerId)
    : _controllerId(controllerId)
    , _token(config.token)
{
    String rest = config.url.substring(8);  // sin "https://"
    int slash = rest.indexOf('/');
    if (slash >= 0) rest = rest.substring(0, slash);
    int colon = rest.indexOf(':');
    _host = colon >= 0 ? rest.substring(0, colon) : rest;
    if (colon >= 0) _port = (uint16_t)rest.substring(colon + 1).toInt();

#if defined(ESP32)
    _client.setCACert(tlsTrust::authorityPem());
    _client.setTimeout(15);  // segundos
#else
    _client.setTrustAnchors(&tlsTrust::authority());
    _client.setX509Time(tlsTrust::now());
    // Con fragmentos de 1 KB (MFLN) el TLS entra en la RAM. Los 16 KB por
    // defecto, no. El servidor tiene que aceptarlo (Cloudflare no lo hace).
    _client.setBufferSizes(1024, 512);
#endif
    _http.setReuse(true);
    _http.setTimeout(15000);
}

bool DdiClient::begin(const String& path) {
    if (!_http.begin(_client, _host, _port, path, true)) return false;
    _http.addHeader("Authorization", "TargetToken " + _token);
    _http.addHeader("Accept", "application/json");
    return true;
}

int DdiClient::get(const String& path, String& body) {
    if (!begin(path)) return -100;
    int code = _http.GET();
    if (code == 200) {
        if (_http.getSize() > 4096) code = -101;
        else body = _http.getString();
    }
    _http.end();
    return code;
}

int DdiClient::send(const char* method, const String& path, const String& json) {
    if (!begin(path)) return -100;
    _http.addHeader("Content-Type", "application/json");
    int code = _http.sendRequest(method, json);
    _http.end();
    return code;
}

int DdiClient::download(const String& path, uint32_t expectedSize, const Receiver& receiver) {
    if (!begin(path)) return -100;
    _http.addHeader("Accept", "application/octet-stream", false, true);
    int code = _http.GET();
    if (code != 200) { _http.end(); return code == 0 ? -102 : code; }
    if (_http.getSize() != (int)expectedSize) { _http.end(); return -103; }

    std::unique_ptr<uint8_t[]> buf(new (std::nothrow) uint8_t[1024]);
    if (!buf) { _http.end(); return -104; }

    int result = 0;
    uint32_t received = 0;
    uint32_t lastData = millis();
    while (received < expectedSize) {
        size_t available = _client.available();
        if (!available) {
            if (!_client.connected()) { result = -105; break; }
            if (millis() - lastData > 20000) { result = -106; break; }
            delay(2);
            continue;
        }
        size_t want = expectedSize - received;
        if (want > 1024) want = 1024;
        if (want > available) want = available;
        int n = _client.read(buf.get(), want);
        if (n <= 0) { delay(2); continue; }
        lastData = millis();
        received += n;
        if (!receiver(buf.get(), n, received == expectedSize)) { result = -107; break; }
        yield();
    }
    _http.setReuse(false);
    _http.end();
    return result;
}

String DdiClient::lastError() {
    char text[80];
#if defined(ESP32)
    int code = _client.lastError(text, sizeof(text));
#else
    int code = _client.getLastSSLError(text, sizeof(text));
#endif
    return code ? String(code) + " " + text : String();
}

}  // namespace ota
