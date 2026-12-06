#include "PpcApplication.h"
#include "Platform.h"
#include <LittleFS.h>
#include "PpcConnection.h"
#include "Log.h"
#include "MqttClient.h"
#include "WebServer.h"
#include "Clock.h"
#include "DeviceConfig.h"
#include "TlsTrust.h"
#include "WifiCredentialStorage.h"
#include "ArduinoJson.h"
#include "core/Runtime.h"
#include "ota/FirmwareInfo.h"
#include "ota/OtaService.h"

// Cada cuánto se publican las lecturas (devices/{id}/info) sin que nadie las
// pida. Sin esto no hay histórico ni reglas en la nube. 0 = sólo a pedido.
#ifndef PPC_PUBLISH_INTERVAL_MS
#define PPC_PUBLISH_INTERVAL_MS 60000UL
#endif

// La red propia de la placa (PPC-AP_) se apaga cuando la placa ya está en la
// nube y nadie usa su página durante este tiempo (ver manageAccessPoint)
#ifndef PPC_AP_IDLE_OFF_MS
#define PPC_AP_IDLE_OFF_MS (3UL * 60 * 1000)
#endif
// y vuelve a prenderse si la placa pasa este tiempo sin nube
#ifndef PPC_AP_BACK_ON_MS
#define PPC_AP_BACK_ON_MS 60000UL
#endif

// Arranque de la radio (ver core/StartPolicy.h): se decide en start()
static bool apAtBoot = true;
static bool radioPending = false;
static uint32_t radioAt = 0;
static uint32_t apBackOnMs = PPC_AP_BACK_ON_MS;
static void startRadio();

// Platform globals (ppc-base files reference these via extern declarations)
PpcConnection ppcConnection;
Log logger("192.168.0.214", 5140, "syslog", "esp8266", 115200);
MqttClient mqttClient;

static Runtime runtime;
static ota::OtaService otaService;

PpcApplication::PpcApplication(const char* deviceName, const char* deviceType)
    : _deviceName(deviceName)
    , _deviceType(deviceType)
{}

PpcConnection& PpcApplication::connection() { return ppcConnection; }
Log& PpcApplication::logger() { return ::logger; }
MqttClient& PpcApplication::mqtt() { return mqttClient; }

void PpcApplication::init() {
    // Antes que nada: si una actualización dejó la placa inestable, vuelve atrás
    ota::OtaService::earlyBoot();

    ::logger.init();
    ::logger.logf_P(LOG_INFO, PSTR("Booting %s..."), _deviceName);
    uint16_t boots = ppcCountBoot();
    ::logger.logf_P(LOG_INFO, PSTR("Arranque por: %s (numero %u desde que se enchufo)"), ppcResetReason(), boots);
#if defined(ESP32) && defined(PPC_WIFI_TX_POWER)
    // Algunas SuperMini no conectan a potencia máxima (antena mal adaptada).
    // WiFi.setTxPower() no sirve acá: devuelve false hasta que llega el evento
    // de arranque, así que se fija directo y se repite cada vez que arranca
    // la estación o la red propia.
    esp_wifi_set_max_tx_power(PPC_WIFI_TX_POWER);
    WiFi.onEvent([](arduino_event_id_t) { esp_wifi_set_max_tx_power(PPC_WIFI_TX_POWER); }, ARDUINO_EVENT_WIFI_STA_START);
    WiFi.onEvent([](arduino_event_id_t) { esp_wifi_set_max_tx_power(PPC_WIFI_TX_POWER); }, ARDUINO_EVENT_WIFI_AP_START);
#endif
#if defined(ESP32)
    // Motivo del último corte, para el log (ver Connecting::loop)
    WiFi.onEvent([](arduino_event_id_t, arduino_event_info_t info) {
        ppcLastDisconnectReason = info.wifi_sta_disconnected.reason;
        // Sólo las caídas: no las desconexiones pedidas ni los intentos fallidos
        if (info.wifi_sta_disconnected.reason != WIFI_REASON_ASSOC_LEAVE && ppcWifiWasUp) {
            if (ppcWifiDrops < 0xFFFF) ppcWifiDrops = ppcWifiDrops + 1;
        }
        ppcWifiWasUp = false;
    }, ARDUINO_EVENT_WIFI_STA_DISCONNECTED);
    WiFi.onEvent([](arduino_event_id_t) { ppcWifiWasUp = true; }, ARDUINO_EVENT_WIFI_STA_GOT_IP);
#endif
#if defined(ESP32)
    // Una placa recién grabada trae la partición de archivos sin formato
    if (!LittleFS.begin(true)) ::logger.logf_P(LOG_ERR, PSTR("No se pudo montar LittleFS"));
#endif

    if (!WifiCredentialStorage::init()) {
        ::logger.logf_P(LOG_ERR, PSTR("Failed to initialize WiFi credential storage"));
    }

    _deviceId = ppcMacHex();
    ::logger.logf_P(LOG_INFO, PSTR("Device ID: %s"), _deviceId.c_str());

    mqttClient.begin(&ppcConnection);
    mqttClient.setDeviceInfo(_deviceId, String(_deviceName));
    mqttClient.setDeviceType(String(_deviceType));

    Provisioning config;
    if (DeviceConfig::load(config)) {
        applyConfig(config);
    } else {
        ::logger.logf_P(LOG_WARNING, PSTR("Placa sin credencial: funciona en la red local, sin nube"));
    }
}

void PpcApplication::applyConfig(const Provisioning& config) {
    ::logger.logf_P(LOG_INFO, PSTR("Nube: %s:%u"), config.mqttHost.c_str(), config.mqttPort);
    mqttClient.configure(config.mqttHost.c_str(), config.mqttPort, config.mqttKey.c_str());
    otaService.configure(config.otaUrl.c_str(), config.otaToken.c_str());
}

void PpcApplication::setBusyCheck(std::function<bool()> busy) {
    otaService.setBusyCheck(busy);
}

void PpcApplication::addModule(Module* module) {
    runtime.addModule(module);
}

void PpcApplication::start() {
    // MQTT subscription: base routing + module delegation.
    // Sólo los temas que la placa atiende: con "devices/<id>/+" recibía de
    // vuelta todo lo que ella misma publica (info, presence, link_code).
    std::function<void(String, String)> onMessage =
        [this](String topic, String message) {
            ::logger.logf_P(LOG_INFO, PSTR("MQTT: %s -> %s"), topic.c_str(), message.c_str());
            int lastSlash = topic.lastIndexOf('/');
            if (lastSlash == -1) return;
            String action = topic.substring(lastSlash + 1);

            if (action == "request_info") {
                mqttClient.publishDeviceInfo();
            }
            else {
                // Delegate to modules (e.g. "control" -> TimerMqttAdapter)
                runtime.handleMqttMessage(topic, message);
            }
        };
    mqttClient.subscribe(("devices/" + _deviceId + "/control").c_str(), onMessage);
    mqttClient.subscribe(("devices/" + _deviceId + "/request_info").c_str(), onMessage);

    // Device info callback: delegate to modules or publish basic info
    mqttClient.setDeviceInfoCallback([this]() {
        if (runtime.moduleCount() > 0) {
            runtime.publishDeviceInfo();
        } else {
            String payload = "{\"device_type\":\"" + String(_deviceType)
                           + "\",\"device_id\":\"" + _deviceId + "\"}";
            mqttClient.publish(("devices/" + _deviceId + "/info").c_str(), payload.c_str());
        }
        publishDiagnostics();
    });

    // Register module HTTP routes
    if (runtime.moduleCount() > 0) {
        setDeviceRouteHandler([](AsyncWebServer& server) {
            runtime.registerAllRoutes(server);
        });

        // Collect SPA routes from all modules
        const char* spaRoutes[8];
        int spaCount = 0;
        runtime.getSpaRoutes(spaRoutes, 8, spaCount);
        setDeviceSpaRoutes(spaRoutes, spaCount);
    }

    // WiFi: cuándo y cómo se prende lo decide el motivo del arranque
    ppc::StartPlan plan = ppcStartPlan(WifiCredentialStorage::hasCredentials());
    apAtBoot = plan.apAtBoot;
    apBackOnMs = plan.careful ? plan.apBackOnMs : PPC_AP_BACK_ON_MS;
    radioAt = millis() + plan.radioDelayMs;
    radioPending = true;
    if (plan.careful) {
        ::logger.logf_P(LOG_WARNING, PSTR("Arranque cuidadoso: %u reinicios seguidos sin pedirlos, radio en %lu s"),
                        (unsigned)ppcUnexpectedStreak(), (unsigned long)(plan.radioDelayMs / 1000));
    }
    if (!apAtBoot) ::logger.logf_P(LOG_INFO, PSTR("Arranco sin la red propia: vuelve si no llego a la nube"));
    if (plan.radioDelayMs == 0) startRadio();

    // Module setup (after platform services are ready)
    runtime.setupAll();

    startServer(&ppcConnection);

    Clock& clock = Clock::getInstance();
    clock.start();

    // Mientras se baja una actualización se sigue atendiendo lo que no puede
    // esperar: temporizador, sensores y conexión
    otaService.begin(_deviceId, &mqttClient, &::logger, [] {
        ppcConnection.run();
        runtime.loopAll();
    });

    ::logger.logf_P(LOG_INFO, PSTR("%s setup complete"), _deviceName);
}

// Prende la red propia (si toca en este arranque) y se conecta al Wi-Fi cargado
static void startRadio() {
    radioPending = false;
    if (apAtBoot) ppcConnection.startAP();
    String ssid, password;
    if (WifiCredentialStorage::loadCredentials(ssid, password)) {
        ::logger.logf_P(LOG_INFO, PSTR("Found saved credentials for: %s"), ssid.c_str());
        ppcConnection.connectToNetwork(ssid.c_str(), password.c_str());
    } else {
        ::logger.logf_P(LOG_INFO, PSTR("No saved WiFi credentials, starting in AP mode"));
    }
}

void PpcApplication::loop() {
    Provisioning config;
    if (DeviceConfig::handleSerial(_deviceId, config)) applyConfig(config);
    if (radioPending && (int32_t)(millis() - radioAt) >= 0) startRadio();
    static bool stable = false;
    if (!stable && millis() >= ppc::StartPolicy::STABLE_MS) {
        stable = true;
        ppcMarkStable();  // el próximo reinicio ya no cuenta como "seguido"
    }
    pauseCloudForLocalWeb();
    manageAccessPoint();

    ppcConnection.run();
    Clock::getInstance().run(&ppcConnection);
    loopServer();
    runtime.loopAll();
    mqttClient.loop();
    publishPeriodically();
    otaService.loop();
}

// Mientras alguien usa la página de la placa, la nube se pausa: la página
// necesita la memoria del TLS (con las dos a la vez la placa se reiniciaba)
void PpcApplication::pauseCloudForLocalWeb() {
    static uint32_t lastCheck = 0;
    static bool paused = false;
    // Seguido: entre el primer pedido de la página y la pausa, las dos cosas
    // comparten la memoria
    if (millis() - lastCheck < 50) return;
    lastCheck = millis();
    bool inUse = localWebInUse();
    if (inUse == paused) return;
    paused = inUse;
    if (inUse) {
        ::logger.logf_P(LOG_INFO, PSTR("Pagina local en uso: pauso la nube (memoria libre %u)"), ESP.getFreeHeap());
        mqttClient.suspend(MqttClient::PAUSE_LOCAL_WEB);
    } else {
        ::logger.logf_P(LOG_INFO, PSTR("Pagina local libre: retomo la nube"));
        mqttClient.resume(MqttClient::PAUSE_LOCAL_WEB);
    }
}

// La red propia de la placa sirve para configurarla y vincularla. Con la placa
// ya en la nube se apaga si nadie usa su página: la clave es la misma en todas
// las placas, y un celular que la tiene guardada se conecta solo a una red sin
// internet. Vuelve al enchufar la placa (no si se reinició sola: ver
// core/StartPolicy.h), o si pasa un rato sin nube (se cortó el Wi-Fi, cambió
// la clave, no hay internet) para poder arreglarlo desde ahí.
void PpcApplication::manageAccessPoint() {
    static uint32_t lastCheck = 0;
    static uint32_t apOnSince = 0;
    static uint32_t cloudSince = 0;
    static uint32_t cloudLostSince = 0;
    static bool cloud = false;
    static bool lost = false;
    uint32_t now = millis();
    if (now - lastCheck < 1000) return;
    lastCheck = now;
    if (apOnSince == 0) apOnSince = now;  // se prendió al arrancar

    if (mqttClient.isConnected()) {
        if (!cloud) cloudSince = now;
        cloud = true;
        lost = false;
        if (!ppcConnection.isApOn()) return;
        uint32_t idle = std::min(std::min(now - cloudSince, now - apOnSince), localWebIdleMs());
        if (idle >= PPC_AP_IDLE_OFF_MS) {
            ::logger.logf_P(LOG_INFO, PSTR("En la nube y sin uso de la pagina: apago la red propia"));
            ppcConnection.stopAP();
        }
        return;
    }

    cloud = false;
    // En pausa a propósito (página en uso, actualización): no es una caída
    if (mqttClient.isPaused()) { lost = false; return; }
    if (!lost) cloudLostSince = now;
    lost = true;
    // Con la radio todavía en espera no hay red propia que valga
    if (radioPending) { lost = false; return; }
    if (!ppcConnection.isApOn() && now - cloudLostSince >= apBackOnMs) {
        ::logger.logf_P(LOG_INFO, PSTR("Sin nube hace %lus: prendo la red propia"), (unsigned long)((now - cloudLostSince) / 1000));
        ppcConnection.startAP();
        apOnSince = millis();
    }
}

// Publica las lecturas apenas conecta y después cada PPC_PUBLISH_INTERVAL_MS
void PpcApplication::publishPeriodically() {
    static bool wasConnected = false;
    static unsigned long lastPublish = 0;
    bool connected = mqttClient.isConnected();
    if (connected && PPC_PUBLISH_INTERVAL_MS > 0) {
        unsigned long now = millis();
        if (!wasConnected || now - lastPublish >= PPC_PUBLISH_INTERVAL_MS) {
            lastPublish = now;
            mqttClient.publishDeviceInfo();
        }
    }
    wasConnected = connected;
}

// Estado de la placa, útil para soporte: señal Wi-Fi, memoria libre, uptime y
// por qué arrancó. Con "reset" y "boots" se distingue desde la nube una placa
// que se reinicia (fuente, programa) de una que pierde el Wi-Fi ("drops").
void PpcApplication::publishDiagnostics() {
    String payload = "{\"rssi\":" + String(WiFi.RSSI())
                   + ",\"freeHeap\":" + String(ESP.getFreeHeap())
                   + ",\"uptime\":" + String(millis() / 1000)
                   + ",\"reset\":\"" + ppcResetReason() + "\"";
    if (ppcBootCount()) payload += ",\"boots\":" + String(ppcBootCount());
#if defined(ESP32)
    payload += ",\"drops\":" + String(ppcWifiDrops);
#endif
    payload += String(",\"fw\":\"") + ota::runningFirmware().version + "\"}";
    mqttClient.publish(("devices/" + _deviceId + "/info").c_str(), payload.c_str());
}
