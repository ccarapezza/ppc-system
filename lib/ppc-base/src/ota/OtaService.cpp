// Lo común a las dos plataformas, y el arranque, la vuelta atrás y la instalación
// del ESP8266. Esas tres cosas, para el ESP32, están en OtaServiceEsp32.cpp.
#include "OtaService.h"
#include <ArduinoJson.h>
#include <LittleFS.h>
#if defined(ESP32)
#include <WiFi.h>
#else
#include <ESP8266WiFi.h>
#include <Updater.h>
#include <user_interface.h>
#endif
#include <memory>
#include "../Log.h"
#include "../MqttClient.h"
#include "../TlsTrust.h"
#include "../WebServer.h"
#include "DdiClient.h"
#include "FirmwareInfo.h"
#if defined(ESP8266)
#include "FlashBackup.h"
#include "OtaVerifier.h"
#endif
#include "core/DdiParser.h"

namespace ota {

static const uint32_t FIRST_POLL_MS = 45UL * 1000;
static const uint32_t MIN_POLL_MS = 30UL * 1000;
static const uint32_t MAX_POLL_MS = 24UL * 3600 * 1000;
static const uint8_t MAX_DOWNLOAD_FAILURES = 5;
// Otra conexión TLS, además de la de MQTT: no empezar si alguien ya está usando
// la memoria (por ejemplo, con la página web de la placa abierta)
#if defined(ESP32)
static const uint32_t MIN_HEAP_POLL = 60000;  // el TLS del ESP32 pide unos 45 KB
#else
static const uint32_t MIN_HEAP_POLL = 14000;
static const uint32_t MIN_HEAP_DOWNLOAD = 20000;  // con MQTT en pausa
#endif

static uint32_t largestFreeBlock() {
#if defined(ESP32)
    return ESP.getMaxAllocHeap();
#else
    return ESP.getMaxFreeBlockSize();
#endif
}

#if defined(ESP8266)
// Pausa MQTT para liberar su memoria, y lo retoma al salir
struct MqttPause {
    explicit MqttPause(MqttClient* mqtt) : _mqtt(mqtt) { _mqtt->suspend(MqttClient::PAUSE_OTA); }
    ~MqttPause() { _mqtt->resume(MqttClient::PAUSE_OTA); }
    MqttClient* _mqtt;
};

// ── Arranque y vuelta atrás ─────────────────────────────────────────────────

void OtaService::earlyBoot() {
    uint8_t boots = OtaStore::countBoot();
    if (!LittleFS.begin()) return;
    OtaState state;
    if (!OtaStore::loadState(state) || state.status != OtaStatus::Pending) return;

    if (state.to != runningFirmware().version) {
        // Se cortó la luz antes de que el cargador lo copiara
        state.status = OtaStatus::Failed;
        state.reason = "no se aplico (reinicio antes de instalar)";
        OtaStore::saveState(state);
        return;
    }
    if (BootGuard::onBoot(boots) == Health::Rollback) rollback(state, "el firmware nuevo se reinicia solo");
}

void OtaService::rollback(OtaState& state, const char* reason) {
    if (!FlashBackup::isValid(state.backupSize, state.backupMd5)) {
        // Sin copia sana no hay adónde volver: seguir con lo que hay
        OtaStore::clearState();
        OtaStore::resetBootCount();
        return;
    }
    state.status = OtaStatus::Failed;
    state.reason = reason;
    if (!OtaStore::saveState(state)) return;
    OtaStore::resetBootCount();
    FlashBackup::scheduleRestore(state.backupSize);
    ESP.restart();
}

#endif  // ESP8266

void OtaService::begin(const String& deviceId, MqttClient* mqtt, Log* log, std::function<void()> tick) {
    _deviceId = deviceId;
    _mqtt = mqtt;
    _log = log;
    _tick = tick;
    OtaStore::loadState(_state);
    const FirmwareId& fw = runningFirmware();
    _log->logf_P(LOG_INFO, PSTR("[OTA] Firmware %s %s, %s"), fw.env, fw.version,
               _configured ? "actualizacion remota activa" : "sin credencial OTA");
    if (_state.status == OtaStatus::Pending) {
        _log->logf_P(LOG_INFO, PSTR("[OTA] %s en observacion (antes: %s)"), _state.to.c_str(), _state.from.c_str());
    }
    _nextPoll = millis() + FIRST_POLL_MS;
}

void OtaService::configure(const String& url, const String& token) {
    _config.url = url;
    _config.token = token;
    _configured = _config.valid();
    _nextPoll = millis() + (_log ? 0 : FIRST_POLL_MS);  // al grabarla en caliente, consultar ya
}

void OtaService::superviseHealth() {
    bool wifi = WiFi.status() == WL_CONNECTED;
    if (wifi) _wifiEver = true;
    uint32_t stable = _mqttUp.update(_mqtt->isConnected(), millis());
    if (_state.status != OtaStatus::Pending) return;

    switch (BootGuard::onTick(millis(), stable, _wifiEver)) {
        case Health::Wait:
            return;
        case Health::Confirm:
            _log->logf_P(LOG_INFO, PSTR("[OTA] %s funciona, confirmado"), _state.to.c_str());
            _state.status = OtaStatus::Confirmed;
            OtaStore::saveState(_state);
            OtaStore::resetBootCount();
            _nextPoll = millis();  // avisarle al servidor
            return;
        case Health::Rollback:
            _log->logf_P(LOG_ERR, PSTR("[OTA] El firmware nuevo no logra conectarse: vuelvo al anterior"));
            rollback(_state, "el firmware nuevo no logro conectarse al Wi-Fi");
            return;
    }
}

// ── Consulta periódica ──────────────────────────────────────────────────────

bool OtaService::readyToPoll() {
    if (!_configured || _state.status == OtaStatus::Pending) return false;
    if (_busy && _busy()) return false;  // no es momento: ver setBusyCheck
    // Con alguien usando la página de la placa, la memoria es suya
    if (localWebInUse()) return false;
    if (WiFi.status() != WL_CONNECTED) return false;
    tlsTrust::startClock();
    return (int32_t)(millis() - _nextPoll) >= 0;
}

// El firmware nuevo ya está grabado: reinicia para arrancarlo, pero no en medio
// de algo que no puede cortarse (el reinicio cerraría la válvula de un riego)
void OtaService::restartWhenIdle() {
    if (_busy && _busy()) {
        _log->logf_P(LOG_INFO, PSTR("[OTA] Espero a que termine lo que esta en curso para reiniciar"));
        while (_busy()) {
            _tick();
            delay(20);
        }
    }
    delay(200);
    ESP.restart();
}

void OtaService::loop() {
    superviseHealth();
    if (readyToPoll()) {
        _nextPoll = millis() + _pollEvery;
        poll();
    }
}

void OtaService::poll() {
    uint32_t heapBefore = ESP.getFreeHeap();
    if (heapBefore < MIN_HEAP_POLL) {
        _log->logf_P(LOG_INFO, PSTR("[OTA] Poca memoria (%u), consulto mas tarde"), heapBefore);
        _nextPoll = millis() + MIN_POLL_MS;
        return;
    }
    std::string deployment;
    {
        std::unique_ptr<DdiClient> client(new (std::nothrow) DdiClient(_config, _deviceId));
        if (!client) return;

        if (!reportPending(*client)) return;

        String body;
        int code = client->get(client->rootPath(), body);
        uint32_t heapTls = ESP.getFreeHeap();
        if (code != 200) {
            _log->logf_P(LOG_ERR, PSTR("[OTA] Consulta: HTTP %d %s (libre %u -> %u)"), code,
                       client->lastError().c_str(), heapBefore, heapTls);
            return;
        }
        PollInfo info;
        if (!parsePoll(body.c_str(), info)) return;
        body = String();

        if (info.sleepS) {
            uint32_t ms = info.sleepS > MAX_POLL_MS / 1000 ? MAX_POLL_MS : info.sleepS * 1000UL;
            _pollEvery = ms < MIN_POLL_MS ? MIN_POLL_MS : ms;
            _nextPoll = millis() + _pollEvery + random(_pollEvery / 10 + 1);  // que no consulten todas juntas
        }
        _log->logf_P(LOG_INFO, PSTR("[OTA] Consulta ok (libre %u -> %u, bloque %u)%s"), heapBefore, heapTls,
                   largestFreeBlock(), info.deployment.empty() ? "" : ", hay una actualizacion");

        if (!info.configData.empty() || !_identitySent) {
            const FirmwareId& fw = runningFirmware();
            String json = String("{\"mode\":\"merge\",\"data\":{\"fw_env\":\"") + fw.env + "\",\"fw_version\":\""
                        + fw.version + "\"}}";
            int put = client->send("PUT", client->rootPath() + "/configData", json);
            _identitySent = put >= 200 && put < 300;
        }
        if (!info.cancel.empty()) {
            String cancelBody;
            JsonDocument doc;
            if (client->get(info.cancel.c_str(), cancelBody) == 200
                && deserializeJson(doc, cancelBody) == DeserializationError::Ok) {
                String id = doc["id"] | "";
                int qm = info.cancel.find('?');
                std::string base = qm > 0 ? info.cancel.substr(0, qm) : info.cancel;
                client->send("POST", String(base.c_str()) + "/feedback",
                             "{\"id\":\"" + id + "\",\"status\":{\"execution\":\"closed\",\"result\":{\"finished\":\"success\"},"
                             "\"details\":[\"cancelada por la placa\"]}}");
            }
            return;
        }
        deployment = info.deployment;
    }
    if (!deployment.empty()) install(deployment.c_str());
}

bool OtaService::reportPending(DdiClient& client) {
    if (_state.status == OtaStatus::Idle) return true;
    bool ok = _state.status == OtaStatus::Confirmed;
    String detail = ok ? _state.to + " funcionando" : "volvio a " + _state.from + ": " + _state.reason;
    if (!feedback(client, _state.action, "closed", ok ? "success" : "failure", detail)) return false;
    _state = OtaState();
    OtaStore::clearState();
    return true;
}

bool OtaService::feedback(DdiClient& client, const String& action, const char* execution,
                          const char* finished, const String& detail) {
    JsonDocument doc;
    doc["id"] = action;
    doc["status"]["execution"] = execution;
    doc["status"]["result"]["finished"] = finished;
    doc["status"]["details"].add(detail);
    String json;
    serializeJson(doc, json);
    int code = client.send("POST", client.rootPath() + "/deploymentBase/" + action + "/feedback", json);
    _log->logf_P(LOG_INFO, PSTR("[OTA] Aviso %s/%s: HTTP %d (%s)"), execution, finished, code, detail.c_str());
    // 404/410: la acción ya no existe del lado del servidor, no hay a quién avisarle
    return (code >= 200 && code < 300) || code == 404 || code == 410;
}

#if defined(ESP8266)
// ── Instalación ─────────────────────────────────────────────────────────────

void OtaService::install(const String& deploymentPath) {
    const FirmwareId& running = runningFirmware();
    Deployment dep;
    {
        std::unique_ptr<DdiClient> client(new (std::nothrow) DdiClient(_config, _deviceId));
        if (!client) return;
        String body;
        if (client->get(deploymentPath, body) != 200) return;
        const char* problem = parseDeployment(body.c_str(), dep);
        body = String();
        if (problem) {
            if (!dep.action.empty()) feedback(*client, dep.action.c_str(), "closed", "failure", problem);
            return;
        }
        if (!dep.allowed) {
            _log->logf_P(LOG_INFO, PSTR("[OTA] Hay una actualizacion, pero fuera de la ventana permitida"));
            return;
        }
        if (!FlashBackup::supported()) {
            feedback(*client, dep.action.c_str(), "closed", "failure", "la placa no tiene flash para guardar una copia");
            return;
        }
        feedback(*client, dep.action.c_str(), "download", "none", "guardando copia y bajando");
    }

    // Durante la descarga no hace falta MQTT y su memoria sí
    MqttPause pause(_mqtt);

    // La copia se hace antes de bajar: después ya no hay vuelta atrás posible
    OtaState state;
    _log->logf_P(LOG_INFO, PSTR("[OTA] Guardando copia del firmware actual..."));
    if (!FlashBackup::save(state.backupSize, state.backupMd5, _tick)) {
        std::unique_ptr<DdiClient> client(new (std::nothrow) DdiClient(_config, _deviceId));
        if (client) feedback(*client, dep.action.c_str(), "closed", "failure", "no se pudo guardar la copia de respaldo");
        return;
    }

    if (ESP.getFreeHeap() < MIN_HEAP_DOWNLOAD) {
        _log->logf_P(LOG_INFO, PSTR("[OTA] Poca memoria para bajar (%u), mas tarde"), ESP.getFreeHeap());
        return;
    }
    _log->logf_P(LOG_INFO, PSTR("[OTA] Bajando %u bytes (libre %u)"), dep.size, ESP.getFreeHeap());
    MarkerScanner scanner;
    String problem;      // motivo definitivo: no vale la pena reintentar
    int downloadResult;
    {
        FeedingSha256 hash;
        OtaVerifier verifier;
        std::unique_ptr<DdiClient> client(new (std::nothrow) DdiClient(_config, _deviceId));
        if (!client) return;
        bool started = false;
        bool stateSaved = false;
        uint32_t lastTick = 0;
        uint32_t minHeap = 0xffffffff;
        downloadResult = client->download(dep.path.c_str(), dep.size, [&](uint8_t* data, size_t len, bool last) {
            if (!started) {
                // Si el modo de flash del binario no es el de la placa, el core
                // lo corrige al grabar y la firma deja de coincidir
                if (len < 4 || data[0] != 0xE9) { problem = "no es un firmware de ESP8266"; return false; }
                if (ESP.magicFlashChipMode(data[2]) != ESP.getFlashChipMode()) {
                    problem = "modo de flash distinto al de la placa";
                    return false;
                }
                Update.installSignature(&hash, &verifier);
                if (!Update.begin(dep.size, U_FLASH)) { problem = "no hay lugar: " + Update.getErrorString(); return false; }
                started = true;
            }
            scanner.feed(data, len);
            if (last) {
                // Última oportunidad de descartar: con el archivo completo, el
                // core sólo sabe confirmar. Sin el último bloque no instala.
                Verdict verdict = judge(running, scanner.identity());
                if (verdict != Verdict::Install) { problem = verdictText(verdict); return false; }
                // El estado se guarda antes de confirmar: el firmware nuevo
                // nunca queda instalado sin vigilancia
                state.status = OtaStatus::Pending;
                state.action = dep.action.c_str();
                state.from = running.version;
                state.to = scanner.identity()->version;
                if (!OtaStore::saveState(state)) { problem = "no se pudo guardar el estado"; return false; }
                stateSaved = true;
            }
            if (Update.write(data, len) != len) { problem = "error al grabar: " + Update.getErrorString(); return false; }
            uint32_t heap = ESP.getFreeHeap();
            if (heap < minHeap) minHeap = heap;
            if (millis() - lastTick > 250) { lastTick = millis(); _tick(); }
            return true;
        });
        client.reset();  // liberar la RAM del TLS antes de verificar la firma

        _log->logf_P(LOG_INFO, PSTR("[OTA] Descarga: %d, memoria minima %u"), downloadResult, minHeap);
        if (downloadResult == 0) {
            // Hash del archivo y firma: a 160 MHz tarda la mitad
            uint8_t mhz = system_get_cpu_freq();
            system_update_cpu_freq(SYS_CPU_160MHZ);
            ESP.wdtFeed();
            uint32_t start = millis();
            bool installed = Update.end(false);
            system_update_cpu_freq(mhz);
            _log->logf_P(LOG_INFO, PSTR("[OTA] Verificacion %s en %u ms"), installed ? "ok" : "fallida",
                         (uint32_t)(millis() - start));
            if (!installed) {
                problem = Update.getError() == UPDATE_ERROR_SIGN ? String("firma invalida")
                                                                 : "instalacion: " + Update.getErrorString();
                Update.clearError();
            }
        } else if (started) {
            Update.end(false);  // incompleta: se descarta
            Update.clearError();
        }
        if (stateSaved && (downloadResult != 0 || !problem.isEmpty())) OtaStore::clearState();
        Update.installSignature(nullptr, nullptr);
    }

    if (downloadResult == 0 && problem.isEmpty()) {
        OtaStore::resetBootCount();
        _log->logf_P(LOG_INFO, PSTR("[OTA] Instalando %s -> %s, reinicio"), state.from.c_str(), state.to.c_str());
        restartWhenIdle();
        return;
    }

    if (problem.isEmpty() && ++_failures < MAX_DOWNLOAD_FAILURES) {
        _log->logf_P(LOG_WARNING, PSTR("[OTA] Descarga cortada (%d), intento %u"), downloadResult, _failures);
        return;  // se reintenta en la próxima consulta
    }
    _failures = 0;
    if (problem.isEmpty()) problem = "descarga fallida (" + String(downloadResult) + ")";
    _log->logf_P(LOG_ERR, PSTR("[OTA] Rechazada: %s"), problem.c_str());
    std::unique_ptr<DdiClient> client(new (std::nothrow) DdiClient(_config, _deviceId));
    if (client) feedback(*client, dep.action.c_str(), "closed", "failure", problem);
}

#endif  // ESP8266

}  // namespace ota
