#ifndef PPC_OTA_STORE_H
#define PPC_OTA_STORE_H

#include <Arduino.h>

namespace ota {

// Servidor y credencial de ESTA placa. Se graban por USB al fabricarla
// (infra/hawkbit/ota.py enroll --port).
struct OtaConfig {
    String url;    // https://host:puerto
    String token;
    bool valid() const { return url.startsWith("https://") && token.length() >= 16; }
};

enum class OtaStatus : uint8_t {
    Idle = 0,
    Pending = 1,     // recién instalado, en observación
    Confirmed = 2,   // funciona; falta avisarle al servidor
    Failed = 3,      // se volvió atrás o no se aplicó; falta avisarle
};

// Sobrevive a reinicios y cortes de luz
struct OtaState {
    OtaStatus status = OtaStatus::Idle;
    String action;        // acción de hawkBit a la que hay que responder
    String from;
    String to;
    String reason;
    uint32_t backupSize = 0;
    String backupMd5;
};

class OtaStore {
public:
    static bool loadConfig(OtaConfig& out);
    static bool saveConfig(const OtaConfig& config);
    static bool loadState(OtaState& out);
    static bool saveState(const OtaState& state);
    static void clearState();

    // Arranques seguidos sin confirmar. Vive en la memoria RTC: sobrevive a
    // cuelgues y reinicios, y se borra al cortar la luz.
    static uint8_t countBoot();
    static void resetBootCount();
};

}  // namespace ota

#endif
