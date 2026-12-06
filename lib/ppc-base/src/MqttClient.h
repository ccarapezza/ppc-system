#ifndef MQTT_CLIENT_H
#define MQTT_CLIENT_H

#include <PubSubClient.h>
#include <WiFiClientSecure.h>
#include <functional>
#include <memory>
#include <vector>
#include <Arduino.h>
#include "PpcConnection.h"

#if defined(ESP32)
typedef WiFiClientSecure PpcTlsClient;
#else
typedef BearSSL::WiFiClientSecure PpcTlsClient;
#endif

enum class MqttState {
    DISCONNECTED,
    CONNECTING,
    CONNECTED
};

class MqttClient {
public:
    void begin(PpcConnection* ppcConnection);
    // Servidor y clave de esta placa. Siempre por TLS; el usuario es su MAC.
    void configure(const String& host, uint16_t port, const String& key);
    bool isConfigured() const { return mqttPort != 0; }
    // Corta y libera la memoria del TLS / la retoma. Cada motivo se pausa y se
    // retoma por separado: vuelve a conectarse cuando no queda ninguno.
    enum PauseReason : uint8_t { PAUSE_OTA = 1, PAUSE_LOCAL_WEB = 2 };
    void suspend(PauseReason reason);
    void resume(PauseReason reason);
    bool isPaused() const { return pauseReasons != 0; }
    // La conexión cifrada ocupa memoria (conectando o conectada)
    bool holdsTls() const { return (bool)tlsClient; }
    void loop();
    void setDeviceInfo(const String& id, const String& name);
    // Set the device type reported in presence messages (e.g. "timer", "thermo")
    void setDeviceType(const String& type);
    // true si el mensaje salió hacia el servidor (sin acuse: puede perderse)
    bool publish(const char* topic, const char* payload);
    // Se puede llamar varias veces: suma el tema. El callback es uno solo.
    void subscribe(const char* topic, std::function<void(String topic, String message)> callback);
    bool isConnected() { return mqttClient.connected(); }
    int getState() { return mqttClient.state(); }
    String getStateName();
    MqttState getMqttState() const { return state; }

    // La vinculacion la decide el backend (codigo de vinculacion); el device
    // solo se entera por el ack. Ya no publica link/unlink: el broker se lo niega.
    bool isLinked() const { return linkedToUser; }
    String getLinkedUserId() const { return linkedUserId; }

    void publishDeviceInfo();
    void setDeviceInfoCallback(std::function<void()> callback);

    String getCurrentLinkCode() const { return currentLinkCode; }

private:
    String deviceId;
    String deviceName;
    String deviceType = "base";  // Default type; set by device firmware

    std::unique_ptr<PpcTlsClient> tlsClient;
    WiFiClient idleClient;  // lo que usa PubSubClient mientras no hay TLS
    PubSubClient mqttClient;
    PpcConnection* ppcConnection;

    std::function<void(String, String)> messageCallback;
    std::vector<String> subscriptionTopics;

    bool linkedToUser = false;
    String linkedUserId = "";

    std::function<void()> deviceInfoCallback = nullptr;

    String mqttHost;
    uint16_t mqttPort = 0;  // 0 = sin configurar
    String mqttKey;
    uint8_t pauseReasons = 0;

    MqttState state = MqttState::DISCONNECTED;
    unsigned long lastConnectionAttempt = 0;
    const unsigned long connectionRetryInterval = 35000;

    void attemptConnect();
    void dropTls();
    void resubscribeTopics();
    void publishDevicePresence();
    void publishDeviceOfflineStatus();
    void setupAckSubscription();
    void handleAckMessage(const String& message);

    // Link code
    String currentLinkCode;
    String previousLinkCode;
    unsigned long lastCodeGenTime = 0;
    static const unsigned long CODE_ROTATION_INTERVAL = 300000; // 5 minutos
    void generateAndPublishLinkCode();
    void publishLinkCode();
    String generateLinkCode();
};

#endif
