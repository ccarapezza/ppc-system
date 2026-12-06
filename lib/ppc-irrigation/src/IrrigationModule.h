#ifndef IRRIGATION_MODULE_H
#define IRRIGATION_MODULE_H

#include <functional>
#include "core/Module.h"
#include "core/IrrigationService.h"
#include "adapters/IrrigationGuard.h"
#include "adapters/OutputValve.h"

class DigitalOutput;
class MqttClient;
class Log;
class AsyncWebServer;

// Foto del riego en un momento, para mostrar o publicar
struct IrrigationStatus {
    int channel = 0;
    bool active = false;
    uint32_t total = 0;      // s del pulso en curso (0 sin pulso)
    uint32_t elapsed = 0;
    uint32_t remaining = 0;
    irrigation::Config config;
    irrigation::LastPulse last;
};

// Riego por pulsos en una salida de la placa (docs/riego/spec-1.4.md).
// Las órdenes llegan por HTTP (otra tarea en el ESP32) y por MQTT: todas pasan
// por los métodos de acá, que no se pisan entre sí.
class IrrigationModule : public Module {
public:
    // output: la salida de la válvula. channel: su número de canal (0 = canal 1)
    IrrigationModule(DigitalOutput& output, int channel, MqttClient& mqtt, Log& log, const char* deviceId);

    const char* getName() const override { return "irrigation"; }
    void setup() override;
    void loop() override;
    void registerRoutes(AsyncWebServer& server) override;
    void handleMqttMessage(const String& topic, const String& message) override;
    void publishDeviceInfo() override;

    // Órdenes
    irrigation::StartError start(uint32_t seconds);
    irrigation::StartError startMl(float ml);
    bool stop();
    bool setFlow(float lph);
    bool setDrippers(uint32_t count);

    IrrigationStatus status();
    bool active();

private:
    void lock();
    void unlock();
    void publishState();

    OutputValve _valve;
    irrigation::IrrigationService _service;
    IrrigationGuard _guard;
    MqttClient& _mqtt;
    Log& _log;
    String _deviceId;
    int _channel;
    void* _mutex = nullptr;

    // Lo último que vio el programa principal, para detectar cambios
    bool _wasActive = false;
    uint32_t _seenRevision = 0;
    irrigation::Config _savedConfig;
    uint32_t _lastPublishMs = 0;
    uint32_t _lastProgressMs = 0;
};

#endif
