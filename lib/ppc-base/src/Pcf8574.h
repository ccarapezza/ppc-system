#ifndef PCF8574_H
#define PCF8574_H

#include "DigitalOutput.h"

#define PCF8574_ADDR 0x27  // Dirección del expansor (PCF8574 con A0-A2 en alto)
#define PCF8574_AUTO 0x00  // Buscar el expansor en 0x20-0x27 (cualquier posición de A0-A2)

/**
 * Bus compartido para un expansor I2C PCF8574.
 *
 * El chip no tiene registros por pin: cada escritura I2C manda el byte
 * completo con el estado de los 8 pines, así que este objeto mantiene un
 * "shadow register" para que cambiar un pin no pise los demás.
 * Al encender, el PCF8574 arranca con todos los pines en HIGH, por lo que
 * con módulos de relé activos por LOW todo queda apagado desde el power-on.
 */
class Pcf8574Bus {
public:
    /**
     * @param address Dirección del chip, o PCF8574_AUTO para tomar el primero
     *        que responda entre 0x20 y 0x27. No se buscan los PCF8574A
     *        (0x38-0x3F): ahí está también la pantalla OLED (0x3C).
     */
    explicit Pcf8574Bus(uint8_t address = PCF8574_ADDR);

    /**
     * Inicializa el bus I2C y detecta el expansor (ACK en su dirección).
     * El shadow inicial se LEE del chip en vez de escribirse: tras un reset
     * del ESP el PCF retiene sus salidas, y asi no se pisa ningun estado.
     * @return true si el chip respondió
     */
    bool begin(uint8_t sdaPin, uint8_t sclPin);

    /**
     * Escribe el nivel lógico de un pin del expansor (P0-P7).
     * Idempotente: si el pin ya está en ese nivel, no genera tráfico I2C
     * ni transiciones eléctricas.
     */
    void writePin(uint8_t bit, bool level);

    bool isPresent() const { return _present; }
    uint8_t address() const { return _address; }  // con PCF8574_AUTO, 0 hasta encontrarlo

private:
    bool writeShadow();

    uint8_t _address;
    uint8_t _shadow = 0xFF; // Estado de power-on del PCF8574: todo HIGH
    bool _present = false;
};

/**
 * Salida digital sobre un pin de un PCF8574.
 */
class Pcf8574Output : public DigitalOutput {
public:
    /**
     * Constructor
     * @param bus Bus del expansor (compartido entre las 8 salidas)
     * @param bit Pin del expansor, P0-P7
     * @param invertLogic true (default) para módulos de relé activos por LOW
     */
    Pcf8574Output(Pcf8574Bus& bus, uint8_t bit, bool invertLogic = true);

    void begin(bool initialState = false) override;
    void turnOn() override;
    void turnOff() override;
    uint8_t getPin() const override;

private:
    Pcf8574Bus& _bus;
    uint8_t _bit;
    bool _invertLogic;
};

#endif // PCF8574_H
