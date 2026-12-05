#include "Platform.h"
#if defined(ESP32)
#include <AsyncTCP.h>
#else
#include <ESPAsyncTCP.h>
#endif
#include <ESPAsyncWebServer.h>
#include <LittleFS.h>
#include "AsyncJson.h"
#include "ArduinoJson.h"
#include "PpcConnection.h"
#include "Clock.h"
#include <WiFiUdp.h>
#include "Log.h"
#include <DNSServer.h>
#include "WifiCredentialStorage.h"
#include "MqttClient.h"
#include "WebServer.h"
#include <vector>

extern Log logger;
extern IPAddress apIP;

static std::function<void(AsyncWebServer&)> _deviceRouteHandler = nullptr;
static std::vector<const char*> _deviceSpaRoutes;

const char *myHostname = "ppc.captiveportal";

DNSServer dnsServer;
AsyncWebServer server(80);

extern MqttClient mqttClient;

static bool localRequestSeen = false;
static uint32_t lastLocalRequestMs = 0;

// Cuánto se considera "en uso" la página después del último pedido. Las
// páginas que muestran datos consultan cada pocos segundos, así que con 30 s
// alcanza; con 2 minutos la placa quedaba sin nube mucho después de cerrarla.
#ifndef PPC_LOCAL_WEB_HOLD_MS
#define PPC_LOCAL_WEB_HOLD_MS 30000UL
#endif

static void markLocalWebUse() {
    lastLocalRequestMs = millis();
    localRequestSeen = true;
}

bool localWebInUse() {
    // Un celular que recién entra a la red de la placa casi siempre abre la
    // página enseguida (el portal cautivo): se pausa la nube de antemano, para
    // que la página no se cargue con la memoria del TLS ocupada. Si después no
    // pide nada, la nube vuelve aunque el celular siga conectado.
    static uint8_t lastStations = 0;
    uint8_t stations = WiFi.softAPgetStationNum();
    if (stations > lastStations) markLocalWebUse();
    lastStations = stations;
    return localRequestSeen && millis() - lastLocalRequestMs < PPC_LOCAL_WEB_HOLD_MS;
}

uint32_t localWebIdleMs() {
    return localRequestSeen ? millis() - lastLocalRequestMs : UINT32_MAX;
}

boolean isIp(String str) {
    for (size_t i = 0; i < str.length(); i++) {
        int c = str.charAt(i);
        if (c != '.' && (c < '0' || c > '9')) { return false; }
    }
    return true;
}

// Pedido a otro nombre: la prueba de internet del sistema (generate_204,
// hotspot-detect...). Se contesta con la redirección a la página de la placa.
static bool isCaptiveProbe(AsyncWebServerRequest* request) {
    String host = request->host();
    return !isIp(host) && !host.equals(String(myHostname) + ".local");
}

// Pedidos que se sirven desde archivos: la página y sus scripts, estilos,
// fuentes e imágenes. Las consultas de la página (JSON) son chicas.
static bool needsMemory(AsyncWebServerRequest* request) {
    if (request->method() != HTTP_GET) return false;
    const String& url = request->url();
    if (url.startsWith("/assets/")) return true;
    int dot = url.lastIndexOf('.');
    if (dot > url.lastIndexOf('/')) return true;  // tiene extensión: un archivo
    return request->hasHeader("Accept") && request->header("Accept").indexOf("text/html") >= 0;
}

// Mientras la nube ocupa la memoria, la placa no puede servir la página
// entera (se cortaban archivos o se reiniciaba). Se contesta esto, que pesa
// casi nada, y al recargarse la nube ya está en pausa (ver localWebInUse).
static const char WAIT_PAGE[] PROGMEM =
    "<!DOCTYPE html><html lang=\"es\"><head><meta charset=\"utf-8\">"
    "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
    "<meta http-equiv=\"refresh\" content=\"2\"><title>PPC</title></head>"
    "<body style=\"font-family:sans-serif;display:grid;place-items:center;height:90vh;color:#0c1b26\">"
    "<p>Abriendo la p&aacute;gina de la placa&hellip;</p></body></html>";

class CaptiveRequestHandler : public AsyncWebHandler {
    bool canHandle(AsyncWebServerRequest* request) const {
        return isCaptiveProbe(request);
    }

    void handleRequest(AsyncWebServerRequest* request) {
        logger.logf_P(LOG_INFO, PSTR("CaptiveRequestHandler: %s"), request->url().c_str());
        AsyncWebServerResponse *response = request->beginResponse(302, "text/plain", "");
        // A la IP y no a un nombre ".local": Android y iOS resuelven ".local"
        // sólo por mDNS, no le preguntan al DNS de la placa, y la página no abría
        response->addHeader("Location", String("http://") + apIP.toString() + "/");
        request->send(response);
    }
};

void setDeviceRouteHandler(std::function<void(AsyncWebServer&)> handler) {
    _deviceRouteHandler = handler;
}

void setDeviceSpaRoutes(std::initializer_list<const char*> routes) {
    _deviceSpaRoutes.assign(routes.begin(), routes.end());
}

void setDeviceSpaRoutes(const char** routes, int count) {
    _deviceSpaRoutes.assign(routes, routes + count);
}

void startServer(PpcConnection *ppcConnection) {

    Clock& clock = Clock::getInstance();

    LittleFS.begin();

    DefaultHeaders::Instance().addHeader("Access-Control-Allow-Origin", "*");
    DefaultHeaders::Instance().addHeader("Access-Control-Allow-Methods", "GET, POST, PUT");
    DefaultHeaders::Instance().addHeader("Access-Control-Allow-Headers", "Content-Type");

    // Cada pedido a la página marca que está en uso (ver localWebInUse). Las
    // pruebas de internet del celular no: se repiten mientras está conectado
    // y no ocupan memoria, y si contaran la nube no volvería nunca.
    server.addMiddleware([](AsyncWebServerRequest* request, ArMiddlewareNext next) {
        if (isCaptiveProbe(request)) return next();
        markLocalWebUse();
        if (mqttClient.holdsTls() && needsMemory(request)) {
            bool page = request->hasHeader("Accept") && request->header("Accept").indexOf("text/html") >= 0;
            if (page) return request->send_P(200, "text/html", WAIT_PAGE);
            AsyncWebServerResponse* busy = request->beginResponse(503, "text/plain", "");
            busy->addHeader("Retry-After", "2");
            return request->send(busy);
        }
        next();
    });

    dnsServer.setErrorReplyCode(DNSReplyCode::NoError);
    dnsServer.start(53, "*", apIP);
    server.addHandler(new CaptiveRequestHandler()).setFilter(ON_AP_FILTER);

    // Serve all static assets from LittleFS /assets/ folder
    // Sin "..": LittleFS los resuelve, y desde /assets/ se llegaba a los archivos
    // con la clave del Wi-Fi y las credenciales de la placa
    server.serveStatic("/assets/", LittleFS, "/assets/").setFilter([](AsyncWebServerRequest* request) {
        return request->url().indexOf("..") < 0;
    });

    // Base SPA routes (all serve index.html for client-side routing)
    server.on("/", HTTP_GET, [](AsyncWebServerRequest *request) {
        request->send(LittleFS, "/index.html", "text/html");
    });
    server.on("/wifi", HTTP_GET, [](AsyncWebServerRequest *request) {
        request->send(LittleFS, "/index.html", "text/html");
    });
    server.on("/clock", HTTP_GET, [](AsyncWebServerRequest *request) {
        request->send(LittleFS, "/index.html", "text/html");
    });
    server.on("/about", HTTP_GET, [](AsyncWebServerRequest *request) {
        request->send(LittleFS, "/index.html", "text/html");
    });
    server.on("/link", HTTP_GET, [](AsyncWebServerRequest *request) {
        request->send(LittleFS, "/index.html", "text/html");
    });

    // Register device-specific API routes BEFORE SPA routes
    // so /thm/readings is matched before /thm serves index.html
    if (_deviceRouteHandler) {
        _deviceRouteHandler(server);
        _deviceRouteHandler = nullptr; // prevent double registration
    }

    // Device-specific SPA routes registered by device firmware
    for (const char* route : _deviceSpaRoutes) {
        server.on(route, HTTP_GET, [](AsyncWebServerRequest *request) {
            request->send(LittleFS, "/index.html", "text/html");
        });
    }

    // Static assets
    server.on("/vite.svg", HTTP_GET, [](AsyncWebServerRequest *request) {
        request->send(LittleFS, "/vite.svg", "image/svg+xml");
    });
    server.on("/logo.svg", HTTP_GET, [](AsyncWebServerRequest *request) {
        request->send(LittleFS, "/logo.svg", "image/svg+xml");
    });
    server.on("/robot-avatar.png", HTTP_GET, [](AsyncWebServerRequest *request) {
        request->send(LittleFS, "/robot-avatar.png", "image/png");
    });
    server.on("/DSEG7Modern-BoldItalic.woff", HTTP_GET, [](AsyncWebServerRequest *request) {
        request->send(LittleFS, "/DSEG7Modern-BoldItalic.woff", "font/woff");
    });
    server.on("/Montserrat.woff2", HTTP_GET, [](AsyncWebServerRequest *request) {
        request->send(LittleFS, "/Montserrat.woff2", "font/woff2");
    });
    server.on("/fontawesome.js", HTTP_GET, [](AsyncWebServerRequest *request) {
        request->send(LittleFS, "/fontawesome.js", "text/javascript");
    });

    // --- Base API endpoints ---

    server.on("/get-time", HTTP_GET, [&clock](AsyncWebServerRequest *request) {
        AsyncJsonResponse* response = new AsyncJsonResponse();
        JsonObject root = response->getRoot().to<JsonObject>();
        root["time"] = clock.getCurrentDate();
        response->setLength();
        request->send(response);
    });

    server.on("/clock-status", HTTP_GET, [&clock](AsyncWebServerRequest *request) {
        AsyncJsonResponse* response = new AsyncJsonResponse();
        JsonObject root = response->getRoot().to<JsonObject>();
        root["ntpEnabled"]       = clock.isNtpEnabled();
        root["ntpSynced"]        = clock.isNtpSynced();
        root["lastNtpSyncEpoch"] = clock.getLastNtpSyncEpoch();
        root["timeZoneOffset"]   = clock.getTimeZoneOffset();
        root["currentTime"]      = clock.getCurrentDate();
        response->setLength();
        request->send(response);
    });

    server.on("/set-clock", HTTP_POST, [&clock](AsyncWebServerRequest *request) {
        AsyncJsonResponse* response = new AsyncJsonResponse();
        JsonObject root = response->getRoot().to<JsonObject>();

        if (!request->hasParam("mode", true)) {
            root["success"] = false;
            root["message"] = "Missing 'mode' parameter (ntp or manual)";
            response->setLength();
            request->send(response);
            return;
        }

        String mode = request->getParam("mode", true)->value();

        if (mode == "ntp") {
            int8_t tz = -3; // default
            if (request->hasParam("timezone", true)) {
                tz = (int8_t)request->getParam("timezone", true)->value().toInt();
            }
            clock.setTimeZoneOffset(tz);
            clock.setNtpEnabled(true);
            root["success"] = true;
            root["message"] = "NTP mode enabled";
        } else if (mode == "manual") {
            if (!request->hasParam("year", true)   ||
                !request->hasParam("month", true)  ||
                !request->hasParam("day", true)    ||
                !request->hasParam("hour", true)   ||
                !request->hasParam("minute", true) ||
                !request->hasParam("second", true)) {
                root["success"] = false;
                root["message"] = "Missing date/time parameters";
                response->setLength();
                request->send(response);
                return;
            }
            uint16_t year   = (uint16_t)request->getParam("year", true)->value().toInt();
            uint8_t  month  = (uint8_t)request->getParam("month", true)->value().toInt();
            uint8_t  day    = (uint8_t)request->getParam("day", true)->value().toInt();
            uint8_t  hour   = (uint8_t)request->getParam("hour", true)->value().toInt();
            uint8_t  minute = (uint8_t)request->getParam("minute", true)->value().toInt();
            uint8_t  second = (uint8_t)request->getParam("second", true)->value().toInt();
            clock.setManualTime(year, month, day, hour, minute, second);
            root["success"] = true;
            root["message"] = "Manual time set";
        } else {
            root["success"] = false;
            root["message"] = "Unknown mode. Use 'ntp' or 'manual'";
        }

        response->setLength();
        request->send(response);
    });

    server.on("/wifi-status", HTTP_GET, [ppcConnection](AsyncWebServerRequest* request) {
        AsyncJsonResponse* response = new AsyncJsonResponse();
        JsonObject root = response->getRoot().to<JsonObject>();
        switch(ppcConnection->getCurrentState()->getType()){
            case DISCONNECTED:
                root["status"] = "disconnected";
                break;
            case CONNECTING:
                root["status"] = "connecting";
                break;
            case CONNECTED:
                root["status"] = "connected";
                root["ssid"] = ppcConnection->getSSID();
                break;
        }
        JsonObject apJsonInfo = root["ap-info"].to<JsonObject>();
        ApInfo apInfo = ppcConnection->getApInfo();
        apJsonInfo["ssid"] = apInfo.ssid;
        apJsonInfo["ip"] = apInfo.ip;
        response->setLength();
        request->send(response);
    });

    server.on("/wifi-scan", HTTP_GET, [](AsyncWebServerRequest *request){
        AsyncJsonResponse* response = new AsyncJsonResponse();
        JsonObject root = response->getRoot().to<JsonObject>();
        JsonArray data = root["data"].to<JsonArray>();
        int n = WiFi.scanComplete();
        if(n == -2){
            WiFi.scanNetworks(true);
        } else if(n){
            for (int i = 0; i < n; ++i){
                JsonObject network = data.add<JsonObject>();
                network["ssid"] = WiFi.SSID(i);
                network["encryptionType"] = ppcEncryption(i);
                network["RSSI"] = WiFi.RSSI(i);
                network["BSSID"] = WiFi.BSSIDstr(i);
                network["channel"] = WiFi.channel(i);
                network["isHidden"] = ppcIsHidden(i);
            }
            WiFi.scanDelete();
            if(WiFi.scanComplete() == -2){
                WiFi.scanNetworks(true);
            }
        }
        response->setLength();
        request->send(response);
    });

    server.on("/wifi-connect", HTTP_POST, [ppcConnection](AsyncWebServerRequest *request){
        AsyncJsonResponse* response = new AsyncJsonResponse();
        JsonObject root = response->getRoot().to<JsonObject>();
        if (request->hasParam("ssid", true) && request->hasParam("password", true)) {
            const char* ssid = request->getParam("ssid", true)->value().c_str();
            const char* password = request->getParam("password", true)->value().c_str();
            WifiCredentialStorage::saveCredentials(ssid, password);
            ppcConnection->connectToNetwork(ssid, password);
            root["status"] = "connecting";
        } else {
            root["status"] = "error";
        }
        response->setLength();
        request->send(response);
    });

    server.on("/wifi-disconnect", HTTP_POST, [ppcConnection](AsyncWebServerRequest *request){
        AsyncJsonResponse* response = new AsyncJsonResponse();
        JsonObject root = response->getRoot().to<JsonObject>();
        ppcConnection->disconnectNetwork();
        root["status"] = "disconnected";
        response->setLength();
        request->send(response);
    });

    server.on("/link-code", HTTP_GET, [](AsyncWebServerRequest *request){
        extern MqttClient mqttClient;
        AsyncJsonResponse* response = new AsyncJsonResponse();
        JsonObject root = response->getRoot().to<JsonObject>();
        root["code"] = mqttClient.getCurrentLinkCode();
        root["device_id"] = WiFi.macAddress().c_str();
        root["device_name"] = "PPC Device";
        response->setLength();
        request->send(response);
    });

    server.onNotFound([](AsyncWebServerRequest *request) {
        if (request->method() == HTTP_OPTIONS) {
            request->send(200);
        } else {
            request->send(404);
        }
    });

    server.begin();
}

void loopServer() {
    dnsServer.processNextRequest();
}
