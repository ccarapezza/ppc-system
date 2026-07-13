#include "PpcApplication.h"
#include "DigitalOutput.h"
#include "Pcf8574.h"
#include "TimerModule.h"
#include "OutputStorage.h"

#define I2C_SDA_PIN D2  // GPIO4
#define I2C_SCL_PIN D1  // GPIO5

PpcApplication app("PPC-T1000", "timer");
Pcf8574Bus expander;  // PCF8574 @ 0x27
DigitalOutput* outputs[3];

void setup() {
    app.init();

    // Leer el registro de estados ANTES de inicializar: cada salida arranca
    // directo en su estado guardado y un canal retenido ON por el PCF no ve
    // ninguna transicion durante el reboot (cero flickering)
    std::vector<bool> saved;
    OutputStorage::loadStates(saved);

    // Relay outputs on PCF8574 P0-P2 (relay modules are active-LOW)
    expander.begin(I2C_SDA_PIN, I2C_SCL_PIN);
    outputs[0] = new Pcf8574Output(expander, 0);
    outputs[1] = new Pcf8574Output(expander, 1);
    outputs[2] = new Pcf8574Output(expander, 2);
    for (int i = 0; i < 3; i++) outputs[i]->begin(i < (int)saved.size() && saved[i]);

    // Wire up the timer module (manual DI)
    app.addModule(new TimerModule(outputs, 3,
                                   app.mqtt(), app.logger(),
                                   app.deviceId().c_str()));
    app.start();
}

void loop() {
    app.loop();
}
