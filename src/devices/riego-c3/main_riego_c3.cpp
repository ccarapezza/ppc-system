#include "PpcApplication.h"
#include "Log.h"
#include "DigitalOutput.h"
#include "Pcf8574.h"
#include "TimerModule.h"
#include "ThmModule.h"
#include "TempModule.h"
#include "OutputStorage.h"
#include "IrrigationModule.h"
#include "OledPanel.h"

// Riego con timer + ventilación sobre un ESP32-C3 SuperMini, en la placa
// hardware/riego-c3: placa de 8 relés por un módulo PCF8574 (J2), con 4 en uso
// (2 electroválvulas, bomba y ventilación) y 4 de reserva (ver RELAY_BITS),
// Tiny RTC (J9), DHT22 (J4), sonda DS18B20 (J5) y pantalla OLED (J7, opcional).
// El caudalímetro (J6, GPIO5) todavía no tiene código.
//
// El canal 1 (electroválvula 1) es además un canal de riego por pulsos, con
// registro de cada riego: ver docs/riego/spec-1.4.md y spec-1.5.md.
//
// Cableado de relés en orden: P0 -> IN1 ... P7 -> IN8. La dirección del PCF8574
// se busca sola entre 0x20 y 0x27; el log dice cuál encontró.
// Sin usar: GPIO2, 8 y 9 (arranque; el 8 es el LED) y GPIO20/21 (libres).
// Actualización remota: lib/ppc-base/src/ota/OtaServiceEsp32.cpp.
#define I2C_SDA_PIN 6
#define I2C_SCL_PIN 7
#define DHT_PIN     3
#define DS18B20_PIN 4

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

// Nombre de cada canal en la pantalla (hasta 15 letras)
static const char* const RELAY_LABELS[] = {"Electrov. 1", "Electrov. 2", "Bomba", "Ventilacion"};

// Los módulos de relé con optoacoplador se activan con LOW: como el PCF8574
// arranca con todas las salidas en alto, los relés quedan apagados desde el
// encendido. Para módulos activos por HIGH: -DPPC_RELAY_ACTIVE_LOW=0
#ifndef PPC_RELAY_ACTIVE_LOW
#define PPC_RELAY_ACTIVE_LOW 1
#endif

PpcApplication app("PPC-RIEGO-C3", "full");  // mismos módulos (timer + thm + temp) que la variante full
Pcf8574Bus expander(PCF8574_AUTO);         // 0x20-0x27, según los jumpers A0-A2
DigitalOutput* outputs[RELAY_COUNT];
TimerModule* timer;
ThmModule* thm;
TempModule* probe;
IrrigationModule* riego;
OledPanel oled;

// Canal de riego: el de la electroválvula 1
static const int IRRIGATION_CHANNEL = 0;

void setup() {
    Serial.begin(115200);
    delay(100);
    Serial.println("\n\n[RIEGO-C3] Boot...");

    app.init();

    // Ayuda para el armado: con el sensor y su pull-up de 4,7k bien puestos, la
    // línea de datos queda en alto aunque se la tire a masa por dentro
    pinMode(DHT_PIN, INPUT_PULLDOWN);
    pinMode(DS18B20_PIN, INPUT_PULLDOWN);
    delay(5);
    // (el registro corta en 100 caracteres: una línea por sensor)
    app.logger().logf_P(LOG_INFO, PSTR("Linea DHT22 (GPIO%d): %s"), DHT_PIN,
                        digitalRead(DHT_PIN) ? "en alto, bien" : "EN BAJO, falta pull-up o cable");
    app.logger().logf_P(LOG_INFO, PSTR("Linea DS18B20 (GPIO%d): %s"), DS18B20_PIN,
                        digitalRead(DS18B20_PIN) ? "en alto, bien" : "EN BAJO, falta pull-up o cable");
    pinMode(DHT_PIN, INPUT);
    pinMode(DS18B20_PIN, INPUT);

    // Leer el registro de estados ANTES de inicializar: cada salida arranca
    // directo en su estado guardado, sin parpadeos durante el reinicio
    std::vector<bool> saved;
    OutputStorage::loadStates(saved);
    // Salvo la electroválvula del riego: arranca siempre cerrada. Si quedó
    // guardada como encendida (pasaba hasta la 1.4.0), se corrige el archivo.
    if (IRRIGATION_CHANNEL < (int)saved.size() && saved[IRRIGATION_CHANNEL]) {
        saved[IRRIGATION_CHANNEL] = false;
        OutputStorage::saveStates(saved);
        app.logger().logf_P(LOG_WARNING, PSTR("La valvula de riego estaba guardada como encendida: corregido"));
    }

    expander.begin(I2C_SDA_PIN, I2C_SCL_PIN);
    for (int i = 0; i < RELAY_COUNT; i++) {
        outputs[i] = new Pcf8574Output(expander, RELAY_BITS[i], PPC_RELAY_ACTIVE_LOW);
        outputs[i]->begin(i < (int)saved.size() && saved[i]);
    }

    timer = new TimerModule(outputs, RELAY_COUNT, app.mqtt(), app.logger(), app.deviceId().c_str());
    // La válvula no se guarda encendida ni se vuelve a encender al arrancar
    timer->service().setVolatileMask(1u << IRRIGATION_CHANNEL);
    app.addModule(timer);

    thm = new ThmModule(DHT_PIN, app.mqtt(), app.logger(), app.deviceId().c_str());
    app.addModule(thm);

    // El DHT22 ya publica "temperature" y "sensorOk" en devices/<id>/info:
    // la sonda usa otros nombres para no pisarlos en la nube
    probe = new TempModule(DS18B20_PIN, app.mqtt(), app.logger(), app.deviceId().c_str(),
                           "probeTemperature", "probeOk");
    app.addModule(probe);

    // Después del temporizador: al arrancar, primero se restauran las salidas
    riego = new IrrigationModule(*outputs[IRRIGATION_CHANNEL], IRRIGATION_CHANNEL, app.mqtt(),
                                      app.logger(), app.deviceId().c_str());
    app.addModule(riego);
    // El riego anota quién abrió la válvula: una orden o un horario
    timer->service().setOutputListener([](int channel, bool state, bool scheduled) {
        if (channel == IRRIGATION_CHANNEL) riego->outputChanged(state, scheduled);
    });
    // Una actualización reinicia la placa: que espere a que termine el riego
    // o a que cierren la válvula
    app.setBusyCheck([] { return riego->busy(); });

    app.start();

    oled.begin(app.logger(), app.mqtt(), RELAY_LABELS);  // después de expander.begin(): usa el mismo I²C
}

void loop() {
    app.loop();
    oled.loop(thm->service(), probe->service(), outputs, RELAY_COUNT, riego);
}
