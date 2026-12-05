#include "PpcApplication.h"
#include "DigitalOutput.h"
#include "Pcf8574.h"
#include "TimerModule.h"
#include "ThmModule.h"
#include "TempModule.h"
#include "OutputStorage.h"

// Riego con timer + ventilación sobre un NodeMCU: placa de 8 relés manejada por
// un módulo PCF8574 (expansor I²C de 8 salidas), con 4 en uso (2 electroválvulas,
// bomba y ventilación) y 4 cableados de reserva (ver RELAY_BITS), DHT22 (aire) y
// sonda DS18B20. Sirve para las dos formas de armarlo, que usan los mismos pines:
//  - protoboard: docs/montaje-riego-protoboard.html y docs/cableado-nodemcu.html,
//    variante "Riego (protoboard)";
//  - placa nueva: hardware/riego-nodemcu (bus I²C a 3,3 V, PCF8574 en J2, Tiny
//    RTC en J9, DHT22 en J4, DS18B20 en J5; el caudalímetro de J6 todavía no
//    tiene código).
//
// Cableado de relés en orden: P0 -> IN1 ... P7 -> IN8. La dirección del PCF8574
// se busca sola entre 0x20 y 0x27 (jumpers A0-A2 en cualquier posición); el log
// dice cuál encontró. Si no responde ninguno, lista lo que hay en el bus I²C.
// RTC DS1307 opcional en el mismo bus: el Clock lo detecta solo y, sin él,
// la hora sale de NTP.
#define I2C_SDA_PIN D2  // GPIO4
#define I2C_SCL_PIN D1  // GPIO5
#define DHT_PIN     D5  // GPIO14
#define DS18B20_PIN D4  // GPIO2: pin de arranque; el pull-up de 4,7k del 1-Wire lo deja en alto

// Canal del timer -> bit del PCF8574 (Px va a IN(x+1) de la placa de relés)
static const uint8_t RELAY_BITS[] = {
    0,  // canal 1: electroválvula 1 (IN1)
    1,  // canal 2: electroválvula 2 (IN2)
    2,  // canal 3: bomba            (IN3)
    3,  // canal 4: ventilación      (IN4)
    // Reserva: IN5-IN8 ya están cableados a P4-P7 y quedan apagados (el PCF
    // arranca con todo en alto). Para usarlos, agregar 4, 5, 6, 7 acá y
    // registrar la placa con --outputs igual al total.
};
static const int RELAY_COUNT = sizeof(RELAY_BITS) / sizeof(RELAY_BITS[0]);

// Los módulos de relé con optoacoplador se activan con LOW: como el PCF8574
// arranca con todas las salidas en alto, los relés quedan apagados desde el
// encendido. Para módulos activos por HIGH: -DPPC_RELAY_ACTIVE_LOW=0
#ifndef PPC_RELAY_ACTIVE_LOW
#define PPC_RELAY_ACTIVE_LOW 1
#endif

PpcApplication app("PPC-RIEGO", "full");  // mismos módulos (timer + thm + temp) que la variante full
Pcf8574Bus expander(PCF8574_AUTO);         // 0x20-0x27, según los jumpers A0-A2
DigitalOutput* outputs[RELAY_COUNT];

void setup() {
    Serial.begin(115200);
    delay(100);
    Serial.println("\n\n[RIEGO] Boot...");

    app.init();

    // Leer el registro de estados ANTES de inicializar: cada salida arranca
    // directo en su estado guardado, sin parpadeos durante el reinicio
    std::vector<bool> saved;
    OutputStorage::loadStates(saved);

    expander.begin(I2C_SDA_PIN, I2C_SCL_PIN);
    for (int i = 0; i < RELAY_COUNT; i++) {
        outputs[i] = new Pcf8574Output(expander, RELAY_BITS[i], PPC_RELAY_ACTIVE_LOW);
        outputs[i]->begin(i < (int)saved.size() && saved[i]);
    }

    app.addModule(new TimerModule(outputs, RELAY_COUNT,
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
