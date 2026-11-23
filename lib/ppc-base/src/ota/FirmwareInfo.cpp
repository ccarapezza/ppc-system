#include "FirmwareInfo.h"

namespace ota {

// Marca que la placa busca en un firmware nuevo antes de instalarlo. Tiene que
// aparecer una sola vez en el binario (ver core/FirmwareId.h).
static const char FIRMWARE_MARKER[] PROGMEM __attribute__((used)) =
    "PPCFW|" PPC_FW_ENV "|" PPC_FW_VERSION "|";

const FirmwareId& runningFirmware() {
    static FirmwareId id = [] {
        char marker[sizeof(FIRMWARE_MARKER)];
        memcpy_P(marker, FIRMWARE_MARKER, sizeof(FIRMWARE_MARKER));
        MarkerScanner scanner;
        scanner.feed(reinterpret_cast<const uint8_t*>(marker), sizeof(marker));
        FirmwareId out{};
        if (scanner.identity()) out = *scanner.identity();
        return out;
    }();
    return id;
}

}  // namespace ota
