#ifndef PPC_OTA_FIRMWARE_INFO_H
#define PPC_OTA_FIRMWARE_INFO_H

#include <Arduino.h>
#include "core/FirmwareId.h"

// La identidad la define scripts/firmware_identity.py al compilar
#ifndef PPC_FW_ENV
#define PPC_FW_ENV "dev"
#endif
#ifndef PPC_FW_VERSION
#define PPC_FW_VERSION "0.0.0"
#endif

namespace ota {

// Identidad del firmware que está corriendo (leída de la marca embebida)
const FirmwareId& runningFirmware();

}  // namespace ota

#endif
