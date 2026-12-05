#if defined(ESP32)
// Actualización remota en el ESP32: arranque, vuelta atrás e instalación.
// La consulta al servidor y los avisos son los de OtaService.cpp.
//
// A diferencia del ESP8266, acá no hace falta copia de respaldo: la flash
// tiene dos particiones de aplicación (app0 / app1). El firmware nuevo se
// graba en la que no está en uso y el anterior queda intacto en la otra;
// volver atrás es pedirle al cargador que arranque de la otra. Tampoco hay
// ventana de riesgo por un corte de luz: hasta el último paso se sigue
// arrancando del firmware anterior.
//
// El archivo es el mismo que el del ESP8266 (infra/hawkbit/ota.py):
// firmware + firma ECDSA P-256 (r||s, 64 bytes) + largo de la firma (4 bytes).
#include "OtaService.h"
#include <LittleFS.h>
#include <Update.h>
#include <WiFi.h>
#include <esp_ota_ops.h>
#include <mbedtls/ecdsa.h>
#include <mbedtls/sha256.h>
#include <memory>
#include "../Log.h"
#include "../MqttClient.h"
#include "DdiClient.h"
#include "FirmwareInfo.h"
#include "core/DdiParser.h"
#include "ota_trust.h"

namespace ota {

static const uint8_t MAX_DOWNLOAD_FAILURES = 5;
static const uint32_t MIN_HEAP_DOWNLOAD = 70000;  // con MQTT en pausa
static const size_t SIG_LEN = 64;
static const size_t TRAILER_LEN = SIG_LEN + 4;

struct MqttPause {
    explicit MqttPause(MqttClient* mqtt) : _mqtt(mqtt) { _mqtt->suspend(MqttClient::PAUSE_OTA); }
    ~MqttPause() { _mqtt->resume(MqttClient::PAUSE_OTA); }
    MqttClient* _mqtt;
};

// ── Arranque y vuelta atrás ─────────────────────────────────────────────────

void OtaService::earlyBoot() {
    uint8_t boots = OtaStore::countBoot();
    if (!LittleFS.begin(true)) return;
    OtaState state;
    if (!OtaStore::loadState(state) || state.status != OtaStatus::Pending) return;

    if (state.to != runningFirmware().version) {
        // Está corriendo otra cosa que la que se instaló (p. ej. se grabó por USB)
        state.status = OtaStatus::Failed;
        state.reason = "no se aplico (reinicio antes de instalar)";
        OtaStore::saveState(state);
        return;
    }
    if (BootGuard::onBoot(boots) == Health::Rollback) rollback(state, "el firmware nuevo se reinicia solo");
}

void OtaService::rollback(OtaState& state, const char* reason) {
    // La otra partición de aplicación: ahí quedó el firmware anterior
    const esp_partition_t* previous = esp_ota_get_next_update_partition(nullptr);
    esp_app_desc_t description;
    if (!previous || esp_ota_get_partition_description(previous, &description) != ESP_OK) {
        // Sin un firmware sano adónde volver: seguir con lo que hay
        OtaStore::clearState();
        OtaStore::resetBootCount();
        return;
    }
    state.status = OtaStatus::Failed;
    state.reason = reason;
    if (!OtaStore::saveState(state)) return;
    OtaStore::resetBootCount();
    if (esp_ota_set_boot_partition(previous) != ESP_OK) return;
    ESP.restart();
}

// ── Firma ───────────────────────────────────────────────────────────────────

static bool verifyWith(const uint8_t* point, const uint8_t* hash, const uint8_t* signature) {
    mbedtls_ecp_group group;
    mbedtls_ecp_point key;
    mbedtls_mpi r, s;
    mbedtls_ecp_group_init(&group);
    mbedtls_ecp_point_init(&key);
    mbedtls_mpi_init(&r);
    mbedtls_mpi_init(&s);
    bool ok = mbedtls_ecp_group_load(&group, MBEDTLS_ECP_DP_SECP256R1) == 0
           && mbedtls_ecp_point_read_binary(&group, &key, point, 65) == 0
           && mbedtls_ecp_check_pubkey(&group, &key) == 0
           && mbedtls_mpi_read_binary(&r, signature, 32) == 0
           && mbedtls_mpi_read_binary(&s, signature + 32, 32) == 0
           && mbedtls_ecdsa_verify(&group, hash, 32, &key, &r, &s) == 0;
    mbedtls_mpi_free(&s);
    mbedtls_mpi_free(&r);
    mbedtls_ecp_point_free(&key);
    mbedtls_ecp_group_free(&group);
    return ok;
}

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
        if (dep.size <= TRAILER_LEN || !esp_ota_get_next_update_partition(nullptr)) {
            feedback(*client, dep.action.c_str(), "closed", "failure", "la placa no tiene una segunda particion de aplicacion");
            return;
        }
        feedback(*client, dep.action.c_str(), "download", "none", "bajando");
    }

    // Durante la descarga no hace falta MQTT y su memoria sí
    MqttPause pause(_mqtt);

    if (ESP.getFreeHeap() < MIN_HEAP_DOWNLOAD) {
        _log->logf_P(LOG_INFO, PSTR("[OTA] Poca memoria para bajar (%u), mas tarde"), (unsigned)ESP.getFreeHeap());
        return;
    }
    _log->logf_P(LOG_INFO, PSTR("[OTA] Bajando %u bytes (libre %u)"), (unsigned)dep.size, (unsigned)ESP.getFreeHeap());

    const uint32_t firmwareSize = dep.size - TRAILER_LEN;
    OtaState state;
    MarkerScanner scanner;
    String problem;      // motivo definitivo: no vale la pena reintentar
    int downloadResult;
    bool started = false;
    {
        mbedtls_sha256_context sha;
        mbedtls_sha256_init(&sha);
        mbedtls_sha256_starts(&sha, 0);
        uint8_t trailer[TRAILER_LEN];
        uint32_t received = 0;
        uint32_t lastTick = 0;

        std::unique_ptr<DdiClient> client(new (std::nothrow) DdiClient(_config, _deviceId));
        if (!client) return;
        downloadResult = client->download(dep.path.c_str(), dep.size, [&](uint8_t* data, size_t len, bool) {
            if (!started) {
                if (len < 4 || data[0] != 0xE9) { problem = "no es un firmware de ESP32"; return false; }
                if (!Update.begin(firmwareSize, U_FLASH)) { problem = String("no hay lugar: ") + Update.errorString(); return false; }
                started = true;
            }
            // Lo que es firmware se graba; la cola (firma y largo) se guarda aparte
            size_t forFlash = received < firmwareSize ? min((size_t)(firmwareSize - received), len) : 0;
            if (forFlash) {
                scanner.feed(data, forFlash);
                mbedtls_sha256_update(&sha, data, forFlash);
                if (Update.write(data, forFlash) != forFlash) { problem = String("error al grabar: ") + Update.errorString(); return false; }
            }
            if (len > forFlash) memcpy(trailer + (received + forFlash - firmwareSize), data + forFlash, len - forFlash);
            received += len;
            if (millis() - lastTick > 250) { lastTick = millis(); _tick(); }
            return true;
        });
        client.reset();

        uint8_t hash[32];
        mbedtls_sha256_finish(&sha, hash);
        mbedtls_sha256_free(&sha);
        _log->logf_P(LOG_INFO, PSTR("[OTA] Descarga: %d"), downloadResult);

        if (downloadResult == 0 && problem.isEmpty()) {
            uint32_t declared = trailer[SIG_LEN] | trailer[SIG_LEN + 1] << 8 | trailer[SIG_LEN + 2] << 16
                              | (uint32_t)trailer[SIG_LEN + 3] << 24;
            uint32_t start = millis();
            bool signedOk = declared == SIG_LEN
                         && (verifyWith(OTA_SIGN_PRIMARY, hash, trailer) || verifyWith(OTA_SIGN_BACKUP, hash, trailer));
            _log->logf_P(LOG_INFO, PSTR("[OTA] Verificacion %s en %u ms"), signedOk ? "ok" : "fallida",
                         (unsigned)(millis() - start));
            Verdict verdict = judge(running, scanner.identity());
            if (!signedOk) problem = "firma invalida";
            else if (verdict != Verdict::Install) problem = verdictText(verdict);
        }
        if (downloadResult == 0 && problem.isEmpty()) {
            // El estado se guarda antes de confirmar: el firmware nuevo nunca
            // queda instalado sin vigilancia
            state.status = OtaStatus::Pending;
            state.action = dep.action.c_str();
            state.from = running.version;
            state.to = scanner.identity()->version;
            if (!OtaStore::saveState(state)) {
                problem = "no se pudo guardar el estado";
            } else if (!Update.end(false)) {  // revisa la imagen y la deja como la de arranque
                problem = String("instalacion: ") + Update.errorString();
                OtaStore::clearState();
            }
        }
        if (started && (downloadResult != 0 || !problem.isEmpty())) Update.abort();
    }

    if (downloadResult == 0 && problem.isEmpty()) {
        OtaStore::resetBootCount();
        _log->logf_P(LOG_INFO, PSTR("[OTA] Instalando %s -> %s, reinicio"), state.from.c_str(), state.to.c_str());
        delay(200);
        ESP.restart();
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

}  // namespace ota
#endif  // ESP32
