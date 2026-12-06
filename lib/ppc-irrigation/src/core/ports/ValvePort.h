#ifndef IRRIGATION_VALVE_PORT_H
#define IRRIGATION_VALVE_PORT_H

// La válvula de un canal de riego. Interfaz pura, sin nada de la placa.
class ValvePort {
public:
    virtual ~ValvePort() = default;
    virtual void open() = 0;
    virtual void close() = 0;
    virtual bool isOpen() const = 0;
};

#endif
