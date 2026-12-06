#ifndef PPC_PLATFORM_H
#define PPC_PLATFORM_H

// Diferencias entre el ESP8266 y el ESP32 (hoy el ESP32-C3) en un solo lugar.
// El resto del código incluye esto en vez de <ESP8266WiFi.h>.
#include <Arduino.h>

// Por qué arrancó la placa, en pocas letras: para el registro, la pantalla y la
// nube. "caida de tension" es la fuente que no aguanta; "error" y "cuelgue",
// el programa.
const char* ppcResetReason();
// Arranques desde que se enchufó: los reinicios lo suman y cortar la luz lo
// vuelve a 1. ppcCountBoot() se llama una vez, al arrancar. 0 = no se sabe.
uint16_t ppcCountBoot();
uint16_t ppcBootCount();

// Cómo prender la radio en este arranque (ver core/StartPolicy.h). Válido
// después de ppcCountBoot(). hasWifi: la placa tiene un Wi-Fi cargado.
#include "core/StartPolicy.h"
ppc::StartPlan ppcStartPlan(bool hasWifi);
// Reinicios involuntarios seguidos, contando el que trajo a este arranque
uint8_t ppcUnexpectedStreak();
// La placa lleva un buen rato encendida: el próximo reinicio no es "seguido"
void ppcMarkStable();

#if defined(ESP32)
#include <WiFi.h>
#include <esp_mac.h>

// Mismo número que ESP.getChipId() del ESP8266: los 3 últimos bytes de la MAC
inline uint32_t ppcChipId() {
    uint8_t mac[6] = {0};
    esp_read_mac(mac, ESP_MAC_WIFI_STA);
    return ((uint32_t)mac[3] << 16) | ((uint32_t)mac[4] << 8) | mac[5];
}

// MAC de la placa sin separadores. No depende de que el Wi-Fi ya esté prendido.
inline String ppcMacHex() {
    uint8_t mac[6] = {0};
    esp_read_mac(mac, ESP_MAC_WIFI_STA);
    char out[13];
    snprintf(out, sizeof(out), "%02X%02X%02X%02X%02X%02X", mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
    return String(out);
}

inline uint32_t ppcRandom() { return esp_random(); }

// La página de la placa espera los códigos del ESP8266: 7 = red abierta
inline uint8_t ppcEncryption(int i) { return WiFi.encryptionType(i) == WIFI_AUTH_OPEN ? 7 : 4; }
inline bool ppcIsHidden(int i) { return WiFi.SSID(i).length() == 0; }
inline bool ppcWrongPassword(wl_status_t) { return false; }  // el ESP32 no lo distingue
#include <esp_wifi.h>
// Motivo (wifi_err_reason_t) del último corte de la estación; lo carga un evento
extern volatile uint8_t ppcLastDisconnectReason;
// Veces que se cayó el Wi-Fi desde el arranque (sin contar las pedidas)
extern volatile uint16_t ppcWifiDrops;
extern volatile bool ppcWifiWasUp;  // tiene IP: el próximo corte es una caída

#else
#include <ESP8266WiFi.h>

inline uint32_t ppcChipId() { return ESP.getChipId(); }
inline String ppcMacHex() { String m = WiFi.macAddress(); m.replace(":", ""); return m; }
inline uint32_t ppcRandom() { return ESP.random(); }
inline uint8_t ppcEncryption(int i) { return WiFi.encryptionType(i); }
inline bool ppcIsHidden(int i) { return WiFi.isHidden(i); }
inline bool ppcWrongPassword(wl_status_t s) { return s == WL_WRONG_PASSWORD; }
#endif

#endif
