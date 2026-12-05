#ifndef THM_MODULE_H
#define THM_MODULE_H

#include "core/Module.h"
#include "core/ThmService.h"
#include "adapters/Dht22Sensor.h"
#include "adapters/ThmMqttAdapter.h"

class MqttClient;
class Log;
class AsyncWebServer;

class ThmModule : public Module {
public:
    // DHT22 en el pin indicado (las placas reales)
    ThmModule(uint8_t dhtPin, MqttClient& mqtt, Log& log, const char* deviceId);
    // Cualquier otro sensor que implemente SensorPort (p. ej. SimulatedSensor)
    ThmModule(SensorPort& sensor, MqttClient& mqtt, Log& log, const char* deviceId);
    ~ThmModule() override;

    const char* getName() const override { return "thm"; }
    void setup() override;
    void loop() override;
    void registerRoutes(AsyncWebServer& server) override;
    const char** getSpaRoutes(int& count) const override;

    void handleMqttMessage(const String& topic, const String& message) override;
    void publishDeviceInfo() override;

    // Últimas lecturas (para mostrarlas en una pantalla)
    const ThmService& service() const { return _service; }

private:
    Dht22Sensor*     _ownedSensor;  // sólo con el constructor por pin; si no, nullptr
    SensorPort&      _sensor;
    ThmService       _service;
    ThmMqttAdapter   _mqttAdapter;
    Log&             _log;
    bool             _lastSensorOk;
    bool             _pinLogged;
    unsigned long    _lastLogTime;

    static const char* _spaRoutes[];
};

#endif
