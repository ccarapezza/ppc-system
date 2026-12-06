#ifndef TEMP_REPORT_H
#define TEMP_REPORT_H

// Lo que la placa informa de la sonda en devices/<id>/info.
//
// Con la sonda en falla va sólo el estado (okKey: false), sin la temperatura.
// La nube guarda en el historial todo valor que recibe: si se mandara, quedaría
// como medición el 0 con que arranca la placa o la última lectura buena
// repetida. Sin ella la nube conserva el último valor y el historial queda con
// un hueco.
//
// Sólo usa ArduinoJson: se prueba en la PC (pio test -e native).
#include <ArduinoJson.h>

namespace temp {

// tempKey/okKey: ver TempMqttAdapter
inline void fillReport(JsonObject out, const char* tempKey, const char* okKey,
                       bool sensorOk, float temperature) {
    if (sensorOk) out[tempKey] = temperature;
    out[okKey] = sensorOk;
}

}  // namespace temp

#endif
