#include "Pcf8574.h"
#include <Wire.h>
#include "Log.h"

// Referencia al logger global
extern Log logger;

Pcf8574Bus::Pcf8574Bus(uint8_t address)
    : _address(address) {
}

bool Pcf8574Bus::begin(uint8_t sdaPin, uint8_t sclPin) {
    Wire.begin(sdaPin, sclPin);

    if (_address == PCF8574_AUTO) {
        // El primero que responda entre 0x20 y 0x27: el módulo puede venir con
        // los jumpers A0-A2 en cualquier posición
        for (uint8_t addr = 0x20; addr <= 0x27 && !_present; addr++) {
            Wire.beginTransmission(addr);
            if (Wire.endTransmission() == 0) {
                _address = addr;
                _present = true;
            }
        }
    } else {
        Wire.beginTransmission(_address);
        _present = (Wire.endTransmission() == 0);
    }

    if (!_present) {
        if (_address == PCF8574_AUTO) {
            logger.logf_P(LOG_ERR, PSTR("PCF8574 not found at 0x20-0x27 (SDA=%d SCL=%d)"), sdaPin, sclPin);
        } else {
            logger.logf_P(LOG_ERR, PSTR("PCF8574 not found at 0x%02X (SDA=%d SCL=%d)"), _address, sdaPin, sclPin);
        }
        // Listar lo que sí responde: un PCF en otra dirección (0x20-0x27, o
        // 0x38-0x3F si es PCF8574A) indica jumpers A0-A2 en otra posición;
        // un bus vacío, SDA/SCL invertidos o sin alimentación
        char found[64] = "";
        size_t len = 0;
        for (uint8_t addr = 0x08; addr < 0x78 && len < sizeof(found) - 6; addr++) {
            Wire.beginTransmission(addr);
            if (Wire.endTransmission() == 0) {
                len += snprintf(found + len, sizeof(found) - len, " 0x%02X", addr);
            }
        }
        logger.logf_P(LOG_ERR, PSTR("I2C devices found:%s"), len ? found : " none");
        return false;
    }

    // Leer el estado actual del puerto en vez de escribirlo: tras un reset del
    // ESP el chip retiene sus salidas y no hay que pisarlas (power-on = 0xFF)
    if (Wire.requestFrom(_address, (uint8_t)1) == 1) {
        _shadow = Wire.read();
    } else {
        _shadow = 0xFF;
    }
    logger.logf_P(LOG_INFO, PSTR("PCF8574 found at 0x%02X (SDA=%d SCL=%d), port state 0x%02X"),
                _address, sdaPin, sclPin, _shadow);
    return true;
}

bool Pcf8574Bus::writeShadow() {
    if (_address == PCF8574_AUTO) return false;  // nunca se encontró el chip
    Wire.beginTransmission(_address);
    Wire.write(_shadow);
    uint8_t result = Wire.endTransmission();
    if (result != 0) {
        _present = false;
        logger.logf_P(LOG_ERR, PSTR("PCF8574 write failed at 0x%02X (I2C error %d)"), _address, result);
        return false;
    }
    return true;
}

void Pcf8574Bus::writePin(uint8_t bit, bool level) {
    if (bit > 7) return;
    uint8_t updated = level ? (_shadow | (1 << bit)) : (_shadow & ~(1 << bit));
    if (updated == _shadow) return; // ya esta en ese nivel: sin trafico ni glitch
    uint8_t previous = _shadow;
    _shadow = updated;
    if (!writeShadow()) {
        // El chip no lo aplico: revertir para que un reintento vuelva a escribir
        _shadow = previous;
    }
}

Pcf8574Output::Pcf8574Output(Pcf8574Bus& bus, uint8_t bit, bool invertLogic)
    : _bus(bus), _bit(bit), _invertLogic(invertLogic) {
}

void Pcf8574Output::begin(bool initialState) {
    setState(initialState);
    logger.logf_P(LOG_INFO, PSTR("PCF8574 output P%d initialized (%s)"), _bit, initialState ? "ON" : "OFF");
}

void Pcf8574Output::turnOn() {
    _state = true;
    _bus.writePin(_bit, _invertLogic ? false : true);
    logger.logf_P(LOG_INFO, PSTR("PCF8574 output P%d turned ON"), _bit);
}

void Pcf8574Output::turnOff() {
    _state = false;
    _bus.writePin(_bit, _invertLogic ? true : false);
    logger.logf_P(LOG_INFO, PSTR("PCF8574 output P%d turned OFF"), _bit);
}

uint8_t Pcf8574Output::getPin() const {
    return _bit;
}
