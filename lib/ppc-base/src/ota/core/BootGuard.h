#ifndef PPC_OTA_BOOT_GUARD_H
#define PPC_OTA_BOOT_GUARD_H

// Decide si un firmware recién instalado se confirma o se vuelve al anterior.
// Sin dependencias de Arduino: se prueba en la PC (pio test -e native).
#include <stdint.h>

namespace ota {

// Hace cuánto que algo está arriba sin cortes
class UpTimer {
public:
    uint32_t update(bool up, uint32_t nowMs) {
        if (up && !_up) _since = nowMs;
        _up = up;
        return up ? nowMs - _since : 0;
    }

private:
    bool _up = false;
    uint32_t _since = 0;
};

enum class Health : uint8_t { Wait, Confirm, Rollback };

struct BootGuard {
    // Arranques sin llegar a confirmarse que se toleran (cuelgues, reinicios)
    static const uint8_t  MAX_BOOTS = 3;
    // Con MQTT conectado alcanza con un rato estable
    static const uint32_t STABLE_MS = 60UL * 1000;
    // Plazo para dar señales de vida
    static const uint32_t DEADLINE_MS = 10UL * 60 * 1000;

    // Al arrancar. boots = arranques de este firmware, contando éste.
    static Health onBoot(uint8_t boots) {
        return boots > MAX_BOOTS ? Health::Rollback : Health::Wait;
    }

    // En el loop, mientras está pendiente de confirmar.
    // - mqttSinceMs: hace cuánto está conectado a MQTT sin cortes (0 = no está)
    // - wifiEver: si el Wi-Fi se conectó alguna vez en este arranque
    static Health onTick(uint32_t uptimeMs, uint32_t mqttSinceMs, bool wifiEver) {
        if (mqttSinceMs >= STABLE_MS) return Health::Confirm;
        if (uptimeMs < DEADLINE_MS) return Health::Wait;
        // Venció el plazo. Sin Wi-Fi: el firmware anterior se conectaba (si no,
        // no habría bajado éste), así que se vuelve atrás. Con Wi-Fi pero sin
        // MQTT: es un problema de la nube, no del firmware.
        return wifiEver ? Health::Confirm : Health::Rollback;
    }
};

}  // namespace ota

#endif
