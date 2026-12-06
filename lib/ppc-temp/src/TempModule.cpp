#include "TempModule.h"
#include "adapters/TempController.h"
#include "MqttClient.h"
#include "Log.h"

static const unsigned long SENSOR_LOG_INTERVAL = 30000;

const char* TempModule::_spaRoutes[] = { "/temp" };

TempModule::TempModule(uint8_t sensorPin, MqttClient& mqtt, Log& log,
                       const char* deviceId, const char* tempKey, const char* okKey)
    : _sensor(sensorPin)
    , _service(_sensor)
    , _mqttAdapter(_service, mqtt, log, deviceId, tempKey, okKey)
    , _log(log)
    , _lastSensorOk(false)
    , _pinLogged(false)
    , _lastLogTime(0)
{}

void TempModule::setup() {
    _sensor.begin();
    _log.logf_P(LOG_INFO, PSTR("[TEMP] DS18B20 sensor initialized on GPIO%d"), _sensor.getPin());

    // Primera lectura por el servicio: así lo primero que se publica ya es una
    // medición (si no, la sonda figura en falla hasta que pasa el primer intervalo)
    delay(1000); // DS18B20 needs time after init
    _service.readNow();
    _lastSensorOk = _service.sensorOk();
    if (_lastSensorOk) {
        _log.logf_P(LOG_INFO, PSTR("[TEMP] Initial read OK: %.1f C"), _service.temperature());
    } else {
        _log.logf_P(LOG_ERR, PSTR("[TEMP] Initial read FAILED - check wiring (DATA->Dx, VCC->3.3V, GND)"));
    }
}

void TempModule::loop() {
    _service.tick();

    bool ok = _service.sensorOk();
    unsigned long now = millis();

    if (!_pinLogged) {
        _log.logf_P(LOG_INFO, PSTR("[TEMP] Using DS18B20 on GPIO%d"), _sensor.getPin());
        _pinLogged = true;
    }

    if (ok && !_lastSensorOk) {
        _log.logf_P(LOG_INFO, PSTR("[TEMP] Sensor recovered: %.1f C"), _service.temperature());
        _lastLogTime = now;
    } else if (ok && (now - _lastLogTime >= SENSOR_LOG_INTERVAL)) {
        _log.logf_P(LOG_INFO, PSTR("[TEMP][GPIO%d] %.1f C"),
                  _sensor.getPin(), _service.temperature());
        _lastLogTime = now;
    } else if (!ok && (_lastSensorOk || (now - _lastLogTime >= SENSOR_LOG_INTERVAL))) {
        _log.logf_P(LOG_ERR, PSTR("[TEMP] Sensor read failed (GPIO%d) - check wiring or sensor"),
                  _sensor.getPin());
        _lastLogTime = now;
    }

    _lastSensorOk = ok;
}

void TempModule::registerRoutes(AsyncWebServer& server) {
    registerTempControllerRoutes(server, _service);
}

const char** TempModule::getSpaRoutes(int& count) const {
    count = 1;
    return const_cast<const char**>(_spaRoutes);
}

void TempModule::handleMqttMessage(const String& topic, const String& message) {
    _mqttAdapter.handleMessage(topic, message);
}

void TempModule::publishDeviceInfo() {
    _mqttAdapter.publishDeviceInfo();
}
