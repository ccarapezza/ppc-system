#ifndef TLS_TRUST_H
#define TLS_TRUST_H

#include <WiFiClientSecure.h>
#include <time.h>

// Confianza TLS compartida por MQTT y OTA: sólo la autoridad propia de PPC.
namespace tlsTrust {

// La autoridad que firma los certificados de los servidores
#if defined(ESP32)
const char* authorityPem();
#else
const BearSSL::X509List& authority();
#endif

// Arranca la hora por internet (UTC). Llamar con Wi-Fi conectado.
void startClock();

// Hora para validar certificados. Si todavía no hay hora de internet (o la red
// bloquea NTP) usa la fecha en que se compiló el firmware: los certificados
// propios se emiten con fecha de inicio anterior, así que valida igual.
time_t now();

}  // namespace tlsTrust

#endif
