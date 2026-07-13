#include "PpcApplication.h"
#include "DigitalOutput.h"
#include "Pcf8574.h"
#include "TimerModule.h"
#include "OutputStorage.h"

// Banco de pruebas del PCF8574: NodeMCU suelto + modulo expansor, nada mas.
// Sin RTC (el Clock degrada a NTP/errores logueados), sin DHT ni 1-Wire.
#define I2C_SDA_PIN D2  // GPIO4
#define I2C_SCL_PIN D1  // GPIO5

#define PCF_OUTPUT_COUNT 8  // se prueban los 8 pines del expansor

PpcApplication app("PPC-PCFTEST", "timer");
Pcf8574Bus expander(0x27);  // modulo suelto: A0-A2 con pull-up = 0x27
DigitalOutput* outputs[PCF_OUTPUT_COUNT];

void setup() {
    Serial.begin(115200);
    delay(100);
    Serial.println("\n\n[PCF-TEST] Boot...");

    app.init();

    // Leer el registro ANTES de inicializar las salidas: cada pin arranca
    // directo en su estado guardado. Como el PCF retiene las salidas durante
    // un reset del ESP y writePin es idempotente, un canal que estaba ON
    // no ve ninguna transicion (cero flickering).
    std::vector<bool> saved;
    OutputStorage::loadStates(saved);

    expander.begin(I2C_SDA_PIN, I2C_SCL_PIN);
    for (int i = 0; i < PCF_OUTPUT_COUNT; i++) {
        // P0: etapa a transistor activa por HIGH (con pull-up externo de 1K a 3V3).
        // P1-P7: activo por LOW (modulos de rele comerciales / LED a 3V3).
        bool invertLogic = (i != 0);
        outputs[i] = new Pcf8574Output(expander, i, invertLogic);
        outputs[i]->begin(i < (int)saved.size() && saved[i]);
    }

    app.addModule(new TimerModule(outputs, PCF_OUTPUT_COUNT,
                                   app.mqtt(), app.logger(),
                                   app.deviceId().c_str()));
    app.start();
}

void loop() {
    app.loop();
}
