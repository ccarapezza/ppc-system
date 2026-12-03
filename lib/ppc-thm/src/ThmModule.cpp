#include "ThmModule.h"
#include "adapters/ThmController.h"
#include "core/VpdCalculator.h"
#include "MqttClient.h"
#include "Log.h"

static const unsigned long SENSOR_LOG_INTERVAL = 30000; // log errors every 30s max

const char* ThmModule::_spaRoutes[] = { "/thm" };

ThmModule::ThmModule(uint8_t dhtPin, MqttClient& mqtt, Log& log,
                     const char* deviceId)
    : _ownedSensor(new Dht22Sensor(dhtPin))
    , _sensor(*_ownedSensor)
    , _service(_sensor)
    , _mqttAdapter(_service, mqtt, log, deviceId)
    , _log(log)
    , _lastSensorOk(false)
    , _pinLogged(false)
    , _lastLogTime(0)
{}

ThmModule::ThmModule(SensorPort& sensor, MqttClient& mqtt, Log& log,
                     const char* deviceId)
    : _ownedSensor(nullptr)
    , _sensor(sensor)
    , _service(_sensor)
    , _mqttAdapter(_service, mqtt, log, deviceId)
    , _log(log)
    , _lastSensorOk(false)
    , _pinLogged(false)
    , _lastLogTime(0)
{}

ThmModule::~ThmModule() {
    delete _ownedSensor;
}

void ThmModule::setup() {
    _sensor.begin();
    if (_sensor.getPin() >= 0) {
        _log.logf_P(LOG_INFO, PSTR("[THM] Sensor initialized on GPIO%d"), _sensor.getPin());
    } else {
        _log.logf_P(LOG_INFO, PSTR("[THM] Simulated sensor (no hardware)"));
    }

    // Initial read through the service, so the published values are real from
    // the start (otherwise they stay at 0 until the first read interval)
    delay(_sensor.warmupMs());
    _service.readNow();
    _lastSensorOk = _service.sensorOk();
    if (_lastSensorOk) {
        _log.logf_P(LOG_INFO, PSTR("[THM] Initial read OK: %.1f C, %.1f %%, VPD %.2f kPa"),
                  _service.temperature(), _service.humidity(), _service.vpd());
    } else {
        _log.logf_P(LOG_ERR, PSTR("[THM] Initial read FAILED - check wiring (DATA->GPIO%d, VCC->3.3V, GND)"),
                    _sensor.getPin());
    }
}

void ThmModule::loop() {
    _service.tick();

    bool ok = _service.sensorOk();
    unsigned long now = millis();

    // Log pin info once (deferred to loop so WiFi/syslog is ready)
    if (!_pinLogged) {
        if (_sensor.getPin() >= 0) {
            _log.logf_P(LOG_INFO, PSTR("[THM] Using DHT22 on GPIO%d"), _sensor.getPin());
        } else {
            _log.logf_P(LOG_INFO, PSTR("[THM] Using simulated sensor"));
        }
        _pinLogged = true;
    }

    // Log on state transitions or periodically
    if (ok && !_lastSensorOk) {
        _log.logf_P(LOG_INFO, PSTR("[THM] Sensor recovered: %.1f C, %.1f %%, VPD %.2f kPa"),
                  _service.temperature(), _service.humidity(), _service.vpd());
        _lastLogTime = now;
    } else if (ok && (now - _lastLogTime >= SENSOR_LOG_INTERVAL)) {
        _log.logf_P(LOG_INFO, PSTR("[THM] %.1f C, %.1f %%, VPD %.2f kPa (%s)"),
                  _service.temperature(), _service.humidity(), _service.vpd(),
                  VpdCalculator::stageName(_service.vpdStage()));
        _lastLogTime = now;
    } else if (!ok && (_lastSensorOk || (now - _lastLogTime >= SENSOR_LOG_INTERVAL))) {
        _log.logf_P(LOG_ERR, PSTR("[THM] Sensor read failed (pin GPIO%d) - check wiring or sensor"),
                  _sensor.getPin());
        _lastLogTime = now;
    }

    _lastSensorOk = ok;
}

void ThmModule::registerRoutes(AsyncWebServer& server) {
    registerThmControllerRoutes(server, _service);
}

const char** ThmModule::getSpaRoutes(int& count) const {
    count = 1;
    return const_cast<const char**>(_spaRoutes);
}

void ThmModule::handleMqttMessage(const String& topic, const String& message) {
    _mqttAdapter.handleMessage(topic, message);
}

void ThmModule::publishDeviceInfo() {
    _mqttAdapter.publishDeviceInfo();
}
