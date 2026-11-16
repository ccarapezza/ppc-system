#ifndef SIMULATED_SENSOR_H
#define SIMULATED_SENSOR_H

#include "core/ports/SensorPort.h"

// Sensor de temperatura/humedad sin hardware, para probar la plataforma de
// punta a punta con un NodeMCU pelado. Simula un "día" comprimido: la
// temperatura sube al mediodía y la humedad baja, con un poco de ruido.
// Con los valores por defecto el VPD recorre varias etapas (de ~0,7 a
// ~1,9 kPa), así que también sirve para probar reglas y alertas.
class SimulatedSensor : public SensorPort {
public:
    explicit SimulatedSensor(unsigned long dayPeriodMs = 30UL * 60UL * 1000UL,
                             float tempMid = 24.0f, float tempAmp = 4.0f,
                             float humMid = 60.0f, float humAmp = 10.0f);

    bool  read() override;
    float getTemperature() const override { return _temperature; }
    float getHumidity() const override { return _humidity; }
    bool  isValid() const override { return true; }

private:
    unsigned long _period;
    float _tempMid, _tempAmp, _humMid, _humAmp;
    float _temperature;
    float _humidity;
};

#endif
