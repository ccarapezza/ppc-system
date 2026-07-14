#include "PpcApplication.h"
#include "DigitalOutput.h"
#include "Pcf8574.h"
#include "TimerModule.h"
#include "ThmModule.h"
#include "OutputStorage.h"

// Custom board (docs/scheme_custom_board.jpeg): ESP-12E soldado directo,
// pines por número de GPIO (no hay serigrafía D* de NodeMCU)
#define I2C_SDA_PIN 4   // GPIO4
#define I2C_SCL_PIN 5   // GPIO5
#define DHT_PIN     2   // GPIO2 — J7 EnchufeSensDh (pin de boot: requiere pull-up)

PpcApplication app("PPC-B1000", "board");
// PCB custom: A0-A2 a GND = direccion 0x20 (verificado en el esquema, net GND).
// OJO: el banco de pruebas con NodeMCU + modulo suelto usa 0x27 (A0-A2 con
// pull-up) -> ese es el default de Pcf8574Bus y lo usa el env ppc-pcf-test.
Pcf8574Bus expander(0x20);
DigitalOutput* outputs[3];

void setup() {
    Serial.begin(115200);
    delay(100);
    Serial.println("\n\n[BOARD] Boot...");

    app.init();

    // Leer el registro de estados ANTES de inicializar: cada salida arranca
    // directo en su estado guardado y un canal retenido ON por el PCF no ve
    // ninguna transicion durante el reboot (cero flickering)
    std::vector<bool> saved;
    OutputStorage::loadStates(saved);

    // P0 dispara el rele onboard (Q2), P1-P2 salen por el header J11
    expander.begin(I2C_SDA_PIN, I2C_SCL_PIN);
    outputs[0] = new Pcf8574Output(expander, 0);
    outputs[1] = new Pcf8574Output(expander, 1);
    outputs[2] = new Pcf8574Output(expander, 2);
    for (int i = 0; i < 3; i++) outputs[i]->begin(i < (int)saved.size() && saved[i]);

    app.addModule(new TimerModule(outputs, 3,
                                   app.mqtt(), app.logger(),
                                   app.deviceId().c_str()));

    app.addModule(new ThmModule(DHT_PIN, app.mqtt(), app.logger(),
                                app.deviceId().c_str()));

    app.start();
}

void loop() {
    app.loop();
}
