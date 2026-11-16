#ifndef SENSOR_PORT_H
#define SENSOR_PORT_H

// Pure interface — no framework includes
class SensorPort {
public:
    virtual ~SensorPort() = default;
    virtual void  begin() {}
    virtual bool  read() = 0;
    virtual float getTemperature() const = 0;
    virtual float getHumidity() const = 0;
    virtual bool  isValid() const = 0;

    // Pin físico del sensor; -1 si no aplica (p. ej. sensor simulado)
    virtual int getPin() const { return -1; }
    // Espera necesaria después de begin() antes de la primera lectura
    virtual unsigned long warmupMs() const { return 0; }
};

#endif
