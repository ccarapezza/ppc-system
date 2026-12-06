#ifndef PPC_OTA_SERVICE_H
#define PPC_OTA_SERVICE_H

#include <Arduino.h>
#include <functional>
#include "OtaStore.h"
#include "core/BootGuard.h"
#include "core/FirmwareId.h"

class Log;
class MqttClient;

namespace ota {

class DdiClient;

// Actualización remota del firmware con hawkBit.
//
// Consulta cada tanto si hay una versión nueva, la baja por HTTPS, verifica
// firma, modelo y versión, guarda una copia del firmware actual y la instala.
// Después queda en observación: si se cuelga o no logra conectarse, vuelve
// sola a la copia. Recién cuando funciona le avisa al servidor que terminó.
//
// Límite del ESP8266: si se corta la luz en los segundos en que el cargador
// copia el firmware nuevo, la placa queda sin arrancar y hay que grabarla por
// USB. La copia de respaldo no cubre ese caso.
class OtaService {
public:
    // Lo primero del arranque: si el firmware nuevo no logra quedarse en pie,
    // vuelve al anterior antes de hacer nada más.
    static void earlyBoot();

    // tick: lo que no se puede dejar de atender mientras se baja (temporizador)
    void begin(const String& deviceId, MqttClient* mqtt, Log* log, std::function<void()> tick);
    void configure(const String& url, const String& token);
    void loop();
    // Mientras busy() dé true no se consulta ni se reinicia para instalar: lo
    // usa lo que no puede cortarse por la mitad (un riego en curso)
    void setBusyCheck(std::function<bool()> busy) { _busy = busy; }

private:
    void superviseHealth();
    bool readyToPoll();
    void poll();
    bool reportPending(DdiClient& client);
    void install(const String& deploymentPath);
    bool feedback(DdiClient& client, const String& action, const char* execution,
                  const char* finished, const String& detail);
    static void rollback(OtaState& state, const char* reason);
    void restartWhenIdle();

    String _deviceId;
    MqttClient* _mqtt = nullptr;
    Log* _log = nullptr;
    std::function<void()> _tick;
    std::function<bool()> _busy;

    OtaConfig _config;
    bool _configured = false;
    OtaState _state;

    uint32_t _nextPoll = 0;
    uint32_t _pollEvery = 5UL * 60 * 1000;
    UpTimer _mqttUp;
    bool _wifiEver = false;
    bool _identitySent = false;
    uint8_t _failures = 0;
};

}  // namespace ota

#endif
