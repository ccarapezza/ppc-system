#ifndef GPIO_OUTPUT_H
#define GPIO_OUTPUT_H

#include "DigitalOutput.h"

/**
 * Salida digital sobre un GPIO directo del ESP.
 */
class GpioOutput : public DigitalOutput {
public:
    /**
     * Constructor
     * @param pin El número de pin para controlar
     * @param invertLogic Si es true, la lógica se invierte (HIGH=apagado, LOW=encendido)
     */
    GpioOutput(uint8_t pin, bool invertLogic = false);

    void begin(bool initialState = false) override;
    void turnOn() override;
    void turnOff() override;
    uint8_t getPin() const override;

private:
    uint8_t _pin;
    bool _invertLogic;
};

#endif // GPIO_OUTPUT_H
