#include <ESP8266WiFi.h>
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
// Fallas a propósito, para probar la vuelta atrás de la OTA:
//   PLATFORMIO_BUILD_FLAGS=-DPPC_TEST_FAULT=n pio run -e ppc-sim
//   1 se cuelga al arrancar   2 se cuelga a los 30 s
//   3 bucle infinito (watchdog)   4 nunca se conecta al Wi-Fi
#ifndef PPC_TEST_FAULT
#define PPC_TEST_FAULT 0
#endif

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

#if PPC_TEST_FAULT == 1
    abort();
#elif PPC_TEST_FAULT == 3
    while (true) {}
#endif
}

void loop() {
#if PPC_TEST_FAULT == 2
    if (millis() > 30000) abort();
#elif PPC_TEST_FAULT == 4
    if (WiFi.status() != WL_DISCONNECTED) WiFi.disconnect();
#endif
    app.loop();
}
