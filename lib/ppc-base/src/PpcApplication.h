#ifndef PPC_APPLICATION_H
#define PPC_APPLICATION_H

#include <Arduino.h>
#include <functional>

class PpcConnection;
class Log;
class MqttClient;
class Module;
struct Provisioning;

class PpcApplication {
public:
    PpcApplication(const char* deviceName, const char* deviceType);

    // Phase 1: init logger, compute deviceId, begin MQTT
    void init();

    // Phase 2: add modules between init() and start()
    void addModule(Module* module);

    // Phase 3: WiFi connect, module setup, web server, clock
    void start();

    // Call from Arduino loop()
    void loop();

    // Mientras busy() dé true la placa no se actualiza ni se reinicia para
    // instalar una actualización (p. ej. durante un riego)
    void setBusyCheck(std::function<bool()> busy);

    // Accessors for dependency injection into modules
    PpcConnection& connection();
    Log& logger();
    MqttClient& mqtt();
    const String& deviceId() const { return _deviceId; }

private:
    void applyConfig(const Provisioning& config);
    void pauseCloudForLocalWeb();
    void manageAccessPoint();
    void publishPeriodically();
    void publishDiagnostics();

    String      _deviceId;
    const char* _deviceName;
    const char* _deviceType;
};

#endif
