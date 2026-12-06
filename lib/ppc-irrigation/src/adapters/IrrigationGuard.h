#ifndef IRRIGATION_GUARD_H
#define IRRIGATION_GUARD_H

#include <Arduino.h>
#include "core/IrrigationService.h"

// Dos resguardos de un riego que no dependen del programa principal:
//
// - El guardián: una tarea aparte que cierra la válvula si pasó el fin
//   previsto de un pulso y sigue abierta (el programa principal puede estar
//   trabado en la red justo cuando toca cerrar).
// - La marca de "válvula abierta", en memoria que sobrevive a un reinicio:
//   dice cuánto llevaba el riego, al segundo, para completar el registro.
//   (Si se corta la luz se pierde: ahí queda lo último que guardó el registro.)
//
// Sólo en el ESP32. En el ESP8266 no hace nada.
class IrrigationGuard {
public:
    explicit IrrigationGuard(irrigation::IrrigationService& service);

    // Al arrancar: devuelve la marca que haya quedado (seq 0 si no hay) y
    // pone en marcha el guardián
    irrigation::RestartMark begin();
    // Se abrió la válvula (pulso o apertura directa): seq es su evento
    void mark(uint32_t seq);
    // Además, si es un pulso: el guardián la cierra si se pasa del tiempo
    void arm(uint32_t totalSeconds);
    // Mientras está abierta, para saber cuánto llevaba si la placa se reinicia
    void progress(uint32_t elapsedSeconds);
    // Se cerró
    void disarm();

    // La tarea del guardián (uso interno)
    void run();

private:
    irrigation::IrrigationService& _service;
    void* _task = nullptr;
    volatile uint32_t _waitMs = 0;
};

#endif
