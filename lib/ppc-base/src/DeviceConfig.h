#ifndef DEVICE_CONFIG_H
#define DEVICE_CONFIG_H

#include <Arduino.h>
#include "core/Provisioning.h"

// Servidores y credenciales de esta placa. Se graban una vez, por USB, al
// fabricarla (infra/factory/board.py). El firmware no trae servidores
// compilados: el mismo binario sirve para cualquier instalación.
//
// Sin grabar, la placa funciona igual en la red local pero no sale a la nube.
class DeviceConfig {
public:
    static bool load(Provisioning& out);

    // Atiende el puerto serie. Devuelve true si se grabó una configuración nueva.
    //   ppc-provision {"mqtt":"host:8883","key":"...","ota":"https://host:8443","token":"..."}
    static bool handleSerial(const String& deviceId, Provisioning& out);

private:
    static bool save(const Provisioning& config);
};

#endif
