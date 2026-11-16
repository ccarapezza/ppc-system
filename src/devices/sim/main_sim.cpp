#include "PpcApplication.h"
#include "DigitalOutput.h"
#include "GpioOutput.h"
#include "TimerModule.h"
#include "ThmModule.h"
#include "OutputStorage.h"
#include "adapters/SimulatedSensor.h"

// NodeMCU suelto, sin nada conectado. Sirve para probar la nube de punta a
// punta (MQTT, histórico, reglas, control, usuarios) sin hardware:
//  - los dos LEDs de la placa hacen de relés (ambos se prenden con LOW)
//  - temperatura y humedad salen de un sensor simulado con un "día" de 30 min;
//    el VPD y la etapa los calcula el mismo código que en las placas reales
#define LED_ESP12_PIN D4  // GPIO2: LED azul del módulo ESP-12
#define LED_BOARD_PIN D0  // GPIO16: LED rojo de la placa NodeMCU

PpcApplication app("PPC-SIM", "board");  // mismos módulos que la placa custom
SimulatedSensor simSensor;
DigitalOutput* outputs[2];

void setup() {
    Serial.begin(115200);
    delay(100);
    Serial.println("\n\n[SIM] Boot...");

    app.init();

    std::vector<bool> saved;
    OutputStorage::loadStates(saved);

    outputs[0] = new GpioOutput(LED_ESP12_PIN, true);
    outputs[1] = new GpioOutput(LED_BOARD_PIN, true);
    for (int i = 0; i < 2; i++) outputs[i]->begin(i < (int)saved.size() && saved[i]);

    app.addModule(new TimerModule(outputs, 2,
                                   app.mqtt(), app.logger(),
                                   app.deviceId().c_str()));

    app.addModule(new ThmModule(simSensor, app.mqtt(), app.logger(),
                                app.deviceId().c_str()));

    app.start();
}

void loop() {
    app.loop();
}
