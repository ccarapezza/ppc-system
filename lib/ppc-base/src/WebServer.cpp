#include <ESP8266WiFi.h>
#include <ESPAsyncTCP.h>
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

static bool localRequestSeen = false;
static uint32_t lastLocalRequestMs = 0;

// Cuánto se considera "en uso" la página después del último pedido. Las
// páginas que muestran datos consultan cada pocos segundos, así que con 30 s
// alcanza; con 2 minutos la placa quedaba sin nube mucho después de cerrarla.
#ifndef PPC_LOCAL_WEB_HOLD_MS
#define PPC_LOCAL_WEB_HOLD_MS 30000UL
#endif

bool localWebInUse() {
    if (WiFi.softAPgetStationNum() > 0) return true;
    return localRequestSeen && millis() - lastLocalRequestMs < PPC_LOCAL_WEB_HOLD_MS;
}

boolean isIp(String str) {
    for (size_t i = 0; i < str.length(); i++) {
        int c = str.charAt(i);
        if (c != '.' && (c < '0' || c > '9')) { return false; }
    }
    return true;
}

class CaptiveRequestHandler : public AsyncWebHandler {
    bool canHandle(__unused AsyncWebServerRequest* request) const {
        String host = request->getHeader("Host")->value();
        boolean isIpHost = isIp(host);
        boolean isMyHostname = host.equals(String(myHostname) + ".local");
        return !isIpHost && !isMyHostname;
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

    // Cada pedido marca que la página está en uso (ver localWebInUse)
    server.addMiddleware([](AsyncWebServerRequest* request, ArMiddlewareNext next) {
        lastLocalRequestMs = millis();
        localRequestSeen = true;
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
                network["encryptionType"] = WiFi.encryptionType(i);
                network["RSSI"] = WiFi.RSSI(i);
                network["BSSID"] = WiFi.BSSIDstr(i);
                network["channel"] = WiFi.channel(i);
                network["isHidden"] = WiFi.isHidden(i);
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
