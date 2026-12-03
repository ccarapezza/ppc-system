#include "PpcApplication.h"
#include "DigitalOutput.h"
#include "GpioOutput.h"
#include "Pcf8574.h"
#include "TimerModule.h"
#include "ThmModule.h"
#include "TempModule.h"
#include "OutputStorage.h"

// Riego con timer + ventilación sobre la placa custom vieja: ESP-12 soldado,
// versión anterior al PCB del KiCad (no trae el PCF8574). Un módulo PCF8574
// en J8 maneja una placa de 8 relés, y el relé de la placa es el canal 9.
//
// Pines medidos con el firmware de sondeo (env ppc-sondeo), placa de frente y
// con la antena arriba:
//   J8 (donde iba el DHT): 1 3V3 · 2 SCL (GPIO5) · 3 SDA (GPIO4) · 4 GND
//   tira de 4 hembras arriba de la antena: GPIO12 · 13 · 14 · 15 (izq. a der.)
//   J7: 3V3 · GPIO2 · GND (DS18B20)
//   GPIO12: LED de la placa
//   relé de la placa: GPIO16, activo por HIGH (salida 1 del firmware anterior)
// El RTC DS1307 de la placa está en el mismo bus I²C: el Clock lo detecta solo.
#define I2C_SDA_PIN     4   // GPIO4, J8-3
#define I2C_SCL_PIN     5   // GPIO5, J8-2
#define DHT_PIN         14  // GPIO14, tercer pin de la tira
#define DS18B20_PIN     2   // GPIO2, J7: pin de arranque, el pull-up del 1-Wire lo deja en alto
#define BOARD_RELAY_PIN 16  // relé de la placa
#define BOARD_LED_PIN   12  // LED de la placa: queda apagado

// Canales 1-8: IN1-IN8 de la placa de relés, cableados en orden P0 -> IN1 ...
// P7 -> IN8. Módulo en 0x20: jumpers A0-A2 del lado de GND, como vino (del
// lado de VCC sería 0x27). Si no responde, el log lista lo que hay en el bus I²C.
static const uint8_t RELAY_BITS[] = {0, 1, 2, 3, 4, 5, 6, 7};
static const int PCF_COUNT = sizeof(RELAY_BITS) / sizeof(RELAY_BITS[0]);
static const int OUTPUT_COUNT = PCF_COUNT + 1;  // + el relé de la placa

// Los módulos de relé con optoacoplador se activan con LOW: como el PCF8574
// arranca con todas las salidas en alto, los relés quedan apagados desde el
// encendido. Para módulos activos por HIGH: -DPPC_RELAY_ACTIVE_LOW=0
#ifndef PPC_RELAY_ACTIVE_LOW
#define PPC_RELAY_ACTIVE_LOW 1
#endif

PpcApplication app("PPC-RIEGO", "full");  // mismos módulos (timer + thm + temp) que la variante full
Pcf8574Bus expander(0x20);                 // jumpers A0-A2 del lado de GND
DigitalOutput* outputs[OUTPUT_COUNT];

void setup() {
    Serial.begin(115200);
    delay(100);
    Serial.println("\n\n[RIEGO-PLACA] Boot...");

    pinMode(BOARD_LED_PIN, OUTPUT);
    digitalWrite(BOARD_LED_PIN, LOW);

    app.init();

    // Leer el registro de estados ANTES de inicializar: cada salida arranca
    // directo en su estado guardado, sin parpadeos durante el reinicio
    std::vector<bool> saved;
    OutputStorage::loadStates(saved);

    expander.begin(I2C_SDA_PIN, I2C_SCL_PIN);
    for (int i = 0; i < PCF_COUNT; i++) {
        outputs[i] = new Pcf8574Output(expander, RELAY_BITS[i], PPC_RELAY_ACTIVE_LOW);
    }
    outputs[PCF_COUNT] = new GpioOutput(BOARD_RELAY_PIN, false);
    for (int i = 0; i < OUTPUT_COUNT; i++) {
        outputs[i]->begin(i < (int)saved.size() && saved[i]);
    }

    app.addModule(new TimerModule(outputs, OUTPUT_COUNT,
                                   app.mqtt(), app.logger(),
                                   app.deviceId().c_str()));

    app.addModule(new ThmModule(DHT_PIN, app.mqtt(), app.logger(),
                                app.deviceId().c_str()));

    // El DHT22 ya publica "temperature" y "sensorOk" en devices/<id>/info:
    // la sonda usa otros nombres para no pisarlos en la nube
    app.addModule(new TempModule(DS18B20_PIN, app.mqtt(), app.logger(),
                                 app.deviceId().c_str(),
                                 "probeTemperature", "probeOk"));

    app.start();
}

void loop() {
    app.loop();
}
