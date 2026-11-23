#include "GpioOutput.h"
#include "Log.h"

// Referencia al logger global
extern Log logger;

GpioOutput::GpioOutput(uint8_t pin, bool invertLogic)
    : _pin(pin), _invertLogic(invertLogic) {
}

void GpioOutput::begin(bool initialState) {
    pinMode(_pin, OUTPUT);
    setState(initialState);
    logger.logf_P(LOG_INFO, PSTR("GPIO output on pin %d initialized"), _pin);
}

void GpioOutput::turnOn() {
    _state = true;
    digitalWrite(_pin, _invertLogic ? LOW : HIGH);
    logger.logf_P(LOG_INFO, PSTR("GPIO output on pin %d turned ON"), _pin);
}

void GpioOutput::turnOff() {
    _state = false;
    digitalWrite(_pin, _invertLogic ? HIGH : LOW);
    logger.logf_P(LOG_INFO, PSTR("GPIO output on pin %d turned OFF"), _pin);
}

uint8_t GpioOutput::getPin() const {
    return _pin;
}
