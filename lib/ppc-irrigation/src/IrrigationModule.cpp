#include "IrrigationModule.h"
#include <ArduinoJson.h>
#include "Clock.h"
#include "Log.h"
#include "MqttClient.h"
#include "adapters/IrrigationController.h"
#include "adapters/IrrigationLogStorage.h"
#include "adapters/IrrigationStorage.h"
#include "core/JournalJson.h"

#if defined(ESP32)
#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>
#endif

using namespace irrigation;

// Mientras riega avisa seguido, para que la cuenta regresiva del portal no se atrase
static const uint32_t ACTIVE_PUBLISH_MS = 5000;
// Cada cuánto mira si hay eventos del registro para mandar a la nube
static const uint32_t EVENT_CHECK_MS = 1000;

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
    IrrigationLogStorage::load(_service.journal());
    // Un riego que quedó sin cerrar (reinicio o corte de luz) se cierra acá
    bool restarted = _service.recoverRestart(_guard.begin());
    _seenRevision = _service.revision();
    _log.logf_P(LOG_INFO, PSTR("[RIEGO] Canal %d: goteros de %.1f L/h x %u, %u riegos en el registro"),
                _channel + 1, _service.config().lph, (unsigned)_service.config().drippers,
                (unsigned)_service.journal().count());
    if (restarted) {
        _log.logf_P(LOG_WARNING, PSTR("[RIEGO] La placa se reinicio regando: llevaba %u s"),
                    (unsigned)_service.last().elapsed);
    }
    // loop() lo guarda en su primera vuelta si cambió algo
}

void IrrigationModule::loop() {
    uint32_t now = millis();
    uint32_t epoch = nowEpoch();
    lock();
    _service.tick(now, epoch);
    bool isActive = _service.active();
    uint32_t revision = _service.revision();
    uint32_t total = _service.total();
    Config config = _service.config();
    LastPulse last = _service.last();
    Event open = _service.journal().pending();  // seq 0: la válvula está cerrada
    uint32_t journalRevision = _service.journal().revision();
    unlock();

    // La válvula se abrió o se cerró (un pulso o la salida encendida por fuera)
    if (open.seq != _seenOpenSeq) {
        if (_seenOpenSeq != 0) {
            _guard.disarm();
            _log.logf_P(LOG_INFO, PSTR("[RIEGO] Fin (%s): %u s, %.0f mL por gotero"), resultName(last.result),
                        (unsigned)last.elapsed, last.ml());
        }
        if (open.seq != 0) {
            _guard.mark(open.seq);
            if (isActive) {
                _guard.arm(total);
                _log.logf_P(LOG_INFO, PSTR("[RIEGO] Pulso de %u s (%.0f mL por gotero), %s"), (unsigned)total,
                            Dosing::mlForSeconds(total, config.lph), sourceName(open.source));
            } else {
                _log.logf_P(LOG_INFO, PSTR("[RIEGO] Valvula abierta sin tiempo de corte (%s)"),
                            sourceName(open.source));
            }
        }
        _seenOpenSeq = open.seq;
    }
    if (open.seq != 0 && now - _lastProgressMs >= 1000) {
        _lastProgressMs = now;
        _guard.progress(open.elapsed);
    }

    // El registro cambió: a la memoria de la placa
    if (journalRevision != _savedJournalRevision) {
        lock();
        Journal copy = _service.journal();
        unlock();
        // Si falla no se insiste hasta el próximo cambio: no desgastar la memoria
        _savedJournalRevision = copy.revision();
        if (!IrrigationLogStorage::save(copy)) {
            _log.logf_P(LOG_ERR, PSTR("[RIEGO] No se pudo guardar el registro de riegos"));
        }
    }

    // Eventos del registro que falta mandar a la nube, de a uno
    if (now - _lastEventCheckMs >= EVENT_CHECK_MS) {
        _lastEventCheckMs = now;
        if (_mqtt.isConnected()) {
            Event due;
            lock();
            const Event* next = _service.journal().nextToSend(now);
            if (next) due = *next;
            unlock();
            if (due.seq != 0 && publishEvent(due)) {
                lock();
                _service.journal().markSent(due.seq, now);
                unlock();
            }
        }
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

StartError IrrigationModule::start(uint32_t seconds, Source source) {
    uint32_t epoch = nowEpoch();
    lock();
    StartError error = _service.start(seconds, millis(), epoch, source);
    unlock();
    return error;
}

StartError IrrigationModule::startMl(float ml, Source source) {
    uint32_t epoch = nowEpoch();
    lock();
    StartError error = _service.startMl(ml, millis(), epoch, source);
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

bool IrrigationModule::busy() {
    lock();
    bool isBusy = _service.active() || _valve.isOpen();
    unlock();
    return isBusy;
}

Journal IrrigationModule::journal() {
    lock();
    Journal copy = _service.journal();
    unlock();
    return copy;
}

void IrrigationModule::outputChanged(bool state, bool scheduled) {
    if (!state) return;  // el cierre lo ve loop(); sólo interesa quién la abrió
    lock();
    _service.hintSource(scheduled ? Source::Schedule : Source::Manual);
    unlock();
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
        // Quien manda la orden puede decir que viene de una programación
        Source source = strcmp(doc["source"] | "", "schedule") == 0 ? Source::Schedule : Source::Manual;
        if (doc["ml"].is<float>()) {
            error = startMl(doc["ml"].as<float>(), source);
        } else if (doc["seconds"].is<float>()) {
            float seconds = doc["seconds"].as<float>();
            if (seconds <= 0) stop();
            else error = start((uint32_t)(seconds + 0.5f), source);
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

// Un riego del registro, en un mensaje aparte: la nube guarda uno por riego
bool IrrigationModule::publishEvent(const Event& event) {
    JsonDocument doc;
    fillEvent(doc["irrigationEvent"].to<JsonObject>(), event);
    String payload;
    serializeJson(doc, payload);
    return _mqtt.publish(("devices/" + _deviceId + "/info").c_str(), payload.c_str());
}
