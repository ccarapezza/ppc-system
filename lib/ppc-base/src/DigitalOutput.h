#ifndef DIGITAL_OUTPUT_H
#define DIGITAL_OUTPUT_H

#include <Arduino.h>

/**
 * Interfaz de salida digital.
 * Implementaciones: GpioOutput (pin directo del ESP) y
 * Pcf8574Output (pin de un expansor I2C PCF8574).
 */
class DigitalOutput {
public:
    virtual ~DigitalOutput() {}

    /**
     * Inicializa la salida en el estado indicado (apagada por defecto).
     * Las implementaciones no deben generar transiciones si el hardware
     * ya esta en ese estado (evita glitches en salidas retenidas tras un reset).
     */
    virtual void begin(bool initialState = false) = 0;

    /**
     * Enciende la salida
     */
    virtual void turnOn() = 0;

    /**
     * Apaga la salida
     */
    virtual void turnOff() = 0;

    /**
     * Obtiene el número de pin (GPIO o bit P0-P7 del expansor)
     * @return el número de pin
     */
    virtual uint8_t getPin() const = 0;

    /**
     * Cambia el estado de la salida (de encendido a apagado o viceversa)
     */
    void toggle() { setState(!_state); }

    /**
     * Establece el estado de la salida
     * @param state true para encendido, false para apagado
     */
    void setState(bool state) { state ? turnOn() : turnOff(); }

    /**
     * Obtiene el estado actual de la salida
     * @return true si está encendido, false si está apagado
     */
    bool getState() const { return _state; }

protected:
    bool _state = false;
};

#endif // DIGITAL_OUTPUT_H
