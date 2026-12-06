#include "IrrigationModule.h"
#include <ArduinoJson.h>
#include "Clock.h"
#include "Log.h"
#include "MqttClient.h"
#include "adapters/IrrigationController.h"
#include "adapters/IrrigationStorage.h"

#if defined(ESP32)
#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>
#endif

using namespace irrigation;

// Mientras riega avisa seguido, para que la cuenta regresiva del portal no se atrase
static const uint32_t ACTIVE_PUBLISH_MS = 5000;

// Hora actual en época Unix, 0 si la placa todavía no la tiene
static uint32_t nowEpoch() {
    Clock& clock = Clock::getInstance();
    RtcDateTime now = clock.getCurrentDateTime();
    if (now.Year() < 2024) return 0;
    return now.Unix32Time() - (int32_t)clock.getTimeZoneOffset() * 3600;
}

IrrigationModule::IrrigationModule(DigitalOutput& output, int channel, MqttClient& mqtt, Log& log,
                                   const char* deviceId)
    : _valve(output), _service(_valve), _guard(_service), _mqtt(mqtt), _log(log), _deviceId(deviceId),
      _channel(channel) {
#if defined(ESP32)
    _mutex = xSemaphoreCreateMutex();
#endif
}

void IrrigationModule::lock() {
#if defined(ESP32)
    if (_mutex) xSemaphoreTake(static_cast<SemaphoreHandle_t>(_mutex), portMAX_DELAY);
#endif
}

void IrrigationModule::unlock() {
#if defined(ESP32)
    if (_mutex) xSemaphoreGive(static_cast<SemaphoreHandle_t>(_mutex));
#endif
}

void IrrigationModule::setup() {
    Config config;
    if (IrrigationStorage::load(config)) {
        _service.setFlow(config.lph);
        _service.setDrippers(config.drippers);
    }
    _savedConfig = _service.config();
    _guard.begin();  // deja anotado un pulso que se haya cortado por reinicio
    _seenRevision = _service.revision();
    _log.logf_P(LOG_INFO, PSTR("[RIEGO] Canal %d: goteros de %.1f L/h x %u"), _channel + 1,
                _service.config().lph, (unsigned)_service.config().drippers);
    if (_service.last().result == Result::Restart) {
        _log.logf_P(LOG_WARNING, PSTR("[RIEGO] La placa se reinicio regando: llevaba %u de %u s"),
                    (unsigned)_service.last().elapsed, (unsigned)_service.last().planned);
    }
}

void IrrigationModule::loop() {
    uint32_t now = millis();
    lock();
    _service.tick(now);
    bool isActive = _service.active();
    uint32_t revision = _service.revision();
    uint32_t total = _service.total();
    uint32_t elapsed = _service.elapsed(now);
    uint32_t startEpoch = _service.startEpoch();
    Config config = _service.config();
    LastPulse last = _service.last();
    unlock();

    // Pulso que empieza o termina
    if (isActive && !_wasActive) {
        _guard.arm(total, startEpoch);
        _log.logf_P(LOG_INFO, PSTR("[RIEGO] Pulso de %u s (%.0f mL por gotero)"), (unsigned)total,
                    Dosing::mlForSeconds(total, config.lph));
    } else if (!isActive && _wasActive) {
        _guard.disarm();
        _log.logf_P(LOG_INFO, PSTR("[RIEGO] Fin (%s): %u de %u s"), resultName(last.result),
                    (unsigned)last.elapsed, (unsigned)last.planned);
    }
    if (isActive && now - _lastProgressMs >= 1000) {
        _lastProgressMs = now;
        _guard.progress(elapsed);
    }

    bool changed = revision != _seenRevision;
    if (changed) {
        _seenRevision = revision;
        if (config.lph != _savedConfig.lph || config.drippers != _savedConfig.drippers) {
            if (IrrigationStorage::save(config)) _savedConfig = config;
            else _log.logf_P(LOG_ERR, PSTR("[RIEGO] No se pudieron guardar los ajustes"));
        }
    }
    // Al empezar o terminar cambia también la salida: se publica todo, para
    // que la nube vea el relé en su estado real sin esperar al envío periódico
    if (isActive != _wasActive) {
        _wasActive = isActive;
        _lastPublishMs = now;
        _mqtt.publishDeviceInfo();
    } else if (changed || (isActive && now - _lastPublishMs >= ACTIVE_PUBLISH_MS)) {
        _lastPublishMs = now;
        publishState();
    }
}

void IrrigationModule::registerRoutes(AsyncWebServer& server) {
    registerIrrigationRoutes(server, *this);
}

// ── Órdenes ─────────────────────────────────────────────────────────────────

StartError IrrigationModule::start(uint32_t seconds) {
    uint32_t epoch = nowEpoch();
    lock();
    StartError error = _service.start(seconds, millis(), epoch);
    unlock();
    return error;
}

StartError IrrigationModule::startMl(float ml) {
    uint32_t epoch = nowEpoch();
    lock();
    StartError error = _service.startMl(ml, millis(), epoch);
    unlock();
    return error;
}

bool IrrigationModule::stop() {
    lock();
    bool stopped = _service.stop(millis());
    unlock();
    return stopped;
}

bool IrrigationModule::setFlow(float lph) {
    lock();
    bool ok = _service.setFlow(lph);
    unlock();
    return ok;
}

bool IrrigationModule::setDrippers(uint32_t count) {
    lock();
    bool ok = _service.setDrippers(count);
    unlock();
    return ok;
}

IrrigationStatus IrrigationModule::status() {
    IrrigationStatus s;
    uint32_t now = millis();
    lock();
    s.channel = _channel;
    s.active = _service.active();
    s.total = _service.total();
    s.elapsed = _service.elapsed(now);
    s.remaining = _service.remaining(now);
    s.config = _service.config();
    s.last = _service.last();
    unlock();
    return s;
}

bool IrrigationModule::active() {
    lock();
    bool isActive = _service.active();
    unlock();
    return isActive;
}

// ── Nube ────────────────────────────────────────────────────────────────────

void IrrigationModule::handleMqttMessage(const String& topic, const String& message) {
    if (!topic.endsWith("/control")) return;
    JsonDocument doc;
    if (deserializeJson(doc, message) != DeserializationError::Ok) return;
    const char* type = doc["type"] | "";
    if ((doc["channel"] | 0) != _channel) return;

    if (strcmp(type, "irrigation") == 0) {
        StartError error = StartError::None;
        if (doc["ml"].is<float>()) {
            error = startMl(doc["ml"].as<float>());
        } else if (doc["seconds"].is<float>()) {
            float seconds = doc["seconds"].as<float>();
            if (seconds <= 0) stop();
            else error = start((uint32_t)(seconds + 0.5f));
        } else {
            return;
        }
        if (error != StartError::None) {
            _log.logf_P(LOG_WARNING, PSTR("[RIEGO] Pedido rechazado: %s"), startErrorText(error));
            publishState();  // que quien lo pidió vea que no arrancó
        }
        // Si arrancó o cortó, loop() lo publica en la próxima vuelta
    } else if (strcmp(type, "irrigation_config") == 0) {
        bool ok = true;
        if (doc["lph"].is<float>()) ok = setFlow(doc["lph"].as<float>()) && ok;
        if (doc["drippers"].is<float>()) ok = setDrippers((uint32_t)(doc["drippers"].as<float>() + 0.5f)) && ok;
        if (!ok) {
            _log.logf_P(LOG_WARNING, PSTR("[RIEGO] Ajuste fuera de rango"));
            publishState();
        }
    }
}

void IrrigationModule::publishDeviceInfo() {
    publishState();
}

void IrrigationModule::publishState() {
    JsonDocument doc;
    fillIrrigationStatus(doc["irrigation"].to<JsonObject>(), status());
    String payload;
    serializeJson(doc, payload);
    _mqtt.publish(("devices/" + _deviceId + "/info").c_str(), payload.c_str());
}
