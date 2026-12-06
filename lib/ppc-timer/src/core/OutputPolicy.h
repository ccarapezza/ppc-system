#ifndef OUTPUT_POLICY_H
#define OUTPUT_POLICY_H

// Qué se guarda y qué se restaura del estado de las salidas.
// Sin dependencias de Arduino: se prueba en la PC (pio test -e native).
//
// Una salida "volátil" (un bit por canal en la máscara) no se guarda encendida
// ni se vuelve a encender al arrancar. Es para una electroválvula: después de
// un reinicio tiene que quedar cerrada, pase lo que pase.
#include <stdint.h>

namespace output_policy {

inline bool isVolatile(uint32_t mask, int channel) {
    return channel >= 0 && channel < 32 && ((mask >> channel) & 1u) != 0;
}

// Lo que va al archivo de estados para ese canal
inline bool stateToSave(uint32_t mask, int channel, bool state) {
    return state && !isVolatile(mask, channel);
}

// Si al arrancar hay que encender ese canal, según lo guardado
inline bool shouldRestore(uint32_t mask, int channel, bool saved) {
    return saved && !isVolatile(mask, channel);
}

// Si un cambio manual de ese canal obliga a reescribir el archivo
inline bool changeIsSaved(uint32_t mask, int channel) {
    return !isVolatile(mask, channel);
}

}  // namespace output_policy

#endif
