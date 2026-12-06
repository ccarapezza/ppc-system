#ifndef IRRIGATION_DOSING_H
#define IRRIGATION_DOSING_H

// Cantidad de riego <-> tiempo, para goteros de caudal conocido.
// Sin dependencias de Arduino: se prueba en la PC (pio test -e native).
//
// Un gotero de 4 L/h entrega 4000 mL en 3600 s: 250 mL son 225 s.
// La cantidad es por gotero (por planta) y es estimada: sale del caudal
// nominal, no de un caudalímetro.
#include <stdint.h>

namespace irrigation {

struct Dosing {
    // Segundos para entregar ml por gotero. Redondea al segundo, mínimo 1.
    // 0 si los datos no sirven (cantidad o caudal nulos o negativos).
    static uint32_t secondsForMl(float ml, float lph) {
        if (!(ml > 0) || !(lph > 0)) return 0;
        float seconds = ml * 3.6f / lph;
        if (seconds > 4000000.0f) return 4000000UL;  // lejos del tope: lo rechaza quien llama
        uint32_t rounded = (uint32_t)(seconds + 0.5f);
        return rounded ? rounded : 1;
    }

    // mL que entrega un gotero en ese tiempo
    static float mlForSeconds(uint32_t seconds, float lph) {
        if (!(lph > 0)) return 0;
        return (float)seconds * lph / 3.6f;
    }
};

}  // namespace irrigation

#endif
