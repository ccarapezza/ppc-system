#ifndef IRRIGATION_OUTPUT_VALVE_H
#define IRRIGATION_OUTPUT_VALVE_H

#include "DigitalOutput.h"
#include "core/ports/ValvePort.h"

// La válvula es una salida de la placa (un relé). Se maneja directo, sin pasar
// por el registro de estados del temporizador: el "abierta" de un pulso no se
// guarda, así un reinicio siempre la deja cerrada.
class OutputValve : public ValvePort {
public:
    explicit OutputValve(DigitalOutput& output) : _output(output) {}
    void open() override { _output.turnOn(); }
    void close() override { _output.turnOff(); }
    bool isOpen() const override { return _output.getState(); }

private:
    DigitalOutput& _output;
};

#endif
