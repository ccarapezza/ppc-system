#ifndef IRRIGATION_GUARD_H
#define IRRIGATION_GUARD_H

#include <Arduino.h>
#include "core/IrrigationService.h"

// Dos resguardos de un pulso que no dependen del programa principal:
//
// - El guardián: una tarea aparte que cierra la válvula si pasó el fin
//   previsto y sigue abierta (el programa principal puede estar trabado en la
//   red justo cuando toca cerrar).
// - La marca de "pulso en curso", en memoria que sobrevive a un reinicio: al
//   arrancar se sabe si la placa se reinició regando, para dejarlo anotado.
//
// Sólo en el ESP32. En el ESP8266 no hace nada.
class IrrigationGuard {
public:
    explicit IrrigationGuard(irrigation::IrrigationService& service);

    // Al arrancar: anota en el servicio un pulso que haya quedado sin terminar
    void begin();
    // Al empezar un pulso
    void arm(uint32_t totalSeconds, uint32_t epoch);
    // Durante el pulso, para saber cuánto llevaba si la placa se reinicia
    void progress(uint32_t elapsedSeconds);
    // Al terminar
    void disarm();

    // La tarea del guardián (uso interno)
    void run();

private:
    irrigation::IrrigationService& _service;
    void* _task = nullptr;
    volatile uint32_t _waitMs = 0;
};

#endif
