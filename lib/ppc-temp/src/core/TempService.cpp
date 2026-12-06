#include "TempService.h"
#include "ports/TemperaturePort.h"

TempService::TempService(TemperaturePort& sensor, unsigned long readIntervalMs)
    : _sensor(sensor)
    , _readInterval(readIntervalMs)
    , _lastReadTime(0)
    , _temperature(0.0f)
    , _sensorOk(false)
{}

void TempService::tick() {
    if (millis() - _lastReadTime < _readInterval) return;
    readNow();
}

void TempService::readNow() {
    _lastReadTime = millis();

    if (_sensor.read() && _sensor.isValid()) {
        _temperature = _sensor.getTemperature();
        _sensorOk    = true;
    } else {
        _sensorOk = false;
    }
}
