#ifndef PPC_START_POLICY_H
#define PPC_START_POLICY_H

// Cómo arrancar la radio según por qué arrancó la placa.
// Sin dependencias de Arduino: se prueba en la PC (pio test -e native).
//
// El Wi-Fi es lo que más consume, y más con la red propia (PPC-AP_) prendida:
// transmite todo el tiempo y a toda potencia. Con una fuente justa eso alcanza
// para reiniciar la placa, que al arrancar vuelve a prender todo y se reinicia
// otra vez. Por eso la red propia se prende al arrancar sólo si hay alguien al
// lado (la enchufaron, tocaron el botón), y si la placa viene de un reinicio
// que nadie pidió arranca cuidando el consumo: sin red propia y esperando antes
// de conectarse, cada vez un poco más.
#include <stdint.h>

namespace ppc {

enum class ResetKind : uint8_t {
    Person,    // la enchufaron, tocaron el botón o la grabaron por USB
    Software,  // reinicio pedido por el programa (después de una actualización)
    Brownout,  // la fuente no aguantó
    Fault,     // error del programa o cuelgue
};

struct StartPlan {
    bool apAtBoot;          // prender la red propia al arrancar
    uint32_t radioDelayMs;  // cuánto esperar antes de prender la radio
    uint32_t apBackOnMs;    // sin nube, cuánto esperar para prender la red propia
    bool careful;           // viene de un reinicio que nadie pidió
};

struct StartPolicy {
    // Encendida todo este tiempo, el arranque se da por bueno
    static const uint32_t STABLE_MS = 5UL * 60 * 1000;
    static const uint32_t AP_BACK_ON_MS = 60UL * 1000;
    static const uint32_t CAREFUL_AP_BACK_ON_MS = 5UL * 60 * 1000;
    static const uint32_t DELAY_STEP_MS = 3000;
    static const uint32_t MAX_DELAY_MS = 30000;

    static bool unexpected(ResetKind kind) {
        return kind == ResetKind::Brownout || kind == ResetKind::Fault;
    }

    // Reinicios involuntarios seguidos, contando el que trajo a este arranque.
    // previous: los que había antes (0 si la placa llegó a estar estable).
    static uint8_t nextStreak(ResetKind kind, uint8_t previous) {
        if (!unexpected(kind)) return 0;
        return previous < 255 ? previous + 1 : 255;
    }

    // hasWifi: la placa tiene un Wi-Fi cargado
    static StartPlan plan(ResetKind kind, uint8_t streak, bool hasWifi) {
        StartPlan p;
        p.careful = unexpected(kind);
        // Sin Wi-Fi cargado la red propia es la única forma de entrar a la placa
        p.apAtBoot = !hasWifi || kind == ResetKind::Person;
        p.radioDelayMs = 0;
        p.apBackOnMs = AP_BACK_ON_MS;
        if (p.careful) {
            uint32_t delay = (uint32_t)(streak ? streak : 1) * DELAY_STEP_MS;
            p.radioDelayMs = delay > MAX_DELAY_MS ? MAX_DELAY_MS : delay;
            p.apBackOnMs = CAREFUL_AP_BACK_ON_MS;
        }
        return p;
    }
};

}  // namespace ppc

#endif
