#include "SimulatedSensor.h"
#include "Platform.h"
#include <Arduino.h>
#include <math.h>

SimulatedSensor::SimulatedSensor(unsigned long dayPeriodMs,
                                 float tempMid, float tempAmp,
                                 float humMid, float humAmp)
    : _period(dayPeriodMs > 0 ? dayPeriodMs : 1)
    , _tempMid(tempMid), _tempAmp(tempAmp)
    , _humMid(humMid), _humAmp(humAmp)
    , _temperature(tempMid)
    , _humidity(humMid)
{}

// Ruido uniforme en [-amp, +amp] con el RNG por hardware del ESP
static float noise(float amp) {
    return ((ppcRandom() % 2001) / 1000.0f - 1.0f) * amp;
}

bool SimulatedSensor::read() {
    float phase = (float)(millis() % _period) / (float)_period;  // 0..1 = un "día"
    float wave = sinf(2.0f * (float)M_PI * phase);
    _temperature = _tempMid + _tempAmp * wave + noise(0.3f);
    _humidity    = _humMid  - _humAmp  * wave + noise(1.0f);
    if (_humidity > 100.0f) _humidity = 100.0f;
    if (_humidity < 0.0f)   _humidity = 0.0f;
    return true;
}
