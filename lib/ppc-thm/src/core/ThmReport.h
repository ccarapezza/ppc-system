#ifndef THM_REPORT_H
#define THM_REPORT_H

// Lo que la placa informa del sensor de ambiente en devices/<id>/info.
//
// Con el sensor en falla va sólo "sensorOk": false, sin lecturas. La nube
// guarda en el historial todo valor que recibe: si se mandaran, quedaría como
// medición el 0 con que arranca la placa o la última lectura buena repetida.
// Sin ellas la nube conserva el último valor y el historial queda con un hueco.
//
// Sólo usa ArduinoJson: se prueba en la PC (pio test -e native).
#include <ArduinoJson.h>

namespace thm {

inline void fillReport(JsonObject out, bool sensorOk, float temperature, float humidity,
                       float vpd, const char* stage) {
    if (sensorOk) {
        out["temperature"] = temperature;
        out["humidity"]    = humidity;
        out["vpd"]         = vpd;
        out["stage"]       = stage;
    }
    out["sensorOk"] = sensorOk;
}

}  // namespace thm

#endif
