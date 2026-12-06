#include "Platform.h"

#if defined(ESP32)
#include <esp_system.h>
#include <rom/rtc.h>

const char* ppcResetReason() {
#if CONFIG_IDF_TARGET_ESP32C3
    // El reinicio por el USB del propio chip (al grabarla o al abrir el
    // monitor) no tiene nombre en esp_reset_reason()
    RESET_REASON raw = rtc_get_reset_reason(0);
    if (raw == USB_UART_CHIP_RESET || raw == USB_JTAG_CHIP_RESET) return "USB";
#endif
    switch (esp_reset_reason()) {
        case ESP_RST_POWERON:   return "encendido";
        case ESP_RST_BROWNOUT:  return "caida de tension";
        case ESP_RST_SW:        return "reinicio pedido";
        case ESP_RST_PANIC:     return "error";
        case ESP_RST_INT_WDT:
        case ESP_RST_TASK_WDT:
        case ESP_RST_WDT:       return "cuelgue";
        case ESP_RST_EXT:       return "boton reset";
        case ESP_RST_DEEPSLEEP: return "despertar";
        default:                return "desconocido";
    }
}

static ppc::ResetKind resetKind() {
#if CONFIG_IDF_TARGET_ESP32C3
    RESET_REASON raw = rtc_get_reset_reason(0);
    if (raw == USB_UART_CHIP_RESET || raw == USB_JTAG_CHIP_RESET) return ppc::ResetKind::Person;
#endif
    switch (esp_reset_reason()) {
        case ESP_RST_BROWNOUT:  return ppc::ResetKind::Brownout;
        case ESP_RST_PANIC:
        case ESP_RST_INT_WDT:
        case ESP_RST_TASK_WDT:
        case ESP_RST_WDT:       return ppc::ResetKind::Fault;
        case ESP_RST_SW:
        case ESP_RST_DEEPSLEEP: return ppc::ResetKind::Software;
        default:                return ppc::ResetKind::Person;  // encendido, botón
    }
}

// Memoria que el ESP32 conserva al reiniciarse y pierde al cortar la luz
struct RtcBoots { uint32_t magic; uint32_t count; uint32_t streak; };
static const uint32_t BOOTS_MAGIC = 0xB0075C0E;
static RTC_NOINIT_ATTR RtcBoots rtcBoots;

uint16_t ppcCountBoot() {
    bool known = rtcBoots.magic == BOOTS_MAGIC;
    uint32_t count = known ? rtcBoots.count + 1 : 1;
    if (count > 0xFFFF) count = 0xFFFF;
    uint8_t before = known && rtcBoots.streak <= 255 ? (uint8_t)rtcBoots.streak : 0;
    rtcBoots = {BOOTS_MAGIC, count, ppc::StartPolicy::nextStreak(resetKind(), before)};
    return (uint16_t)count;
}

uint16_t ppcBootCount() { return rtcBoots.magic == BOOTS_MAGIC ? (uint16_t)rtcBoots.count : 0; }
uint8_t ppcUnexpectedStreak() { return rtcBoots.magic == BOOTS_MAGIC ? (uint8_t)rtcBoots.streak : 0; }
void ppcMarkStable() { if (rtcBoots.magic == BOOTS_MAGIC) rtcBoots.streak = 0; }

ppc::StartPlan ppcStartPlan(bool hasWifi) {
    return ppc::StartPolicy::plan(resetKind(), ppcUnexpectedStreak(), hasWifi);
}

#else
extern "C" {
#include <user_interface.h>
}

const char* ppcResetReason() {
    switch (ESP.getResetInfoPtr()->reason) {
        case REASON_DEFAULT_RST:      return "encendido";
        case REASON_SOFT_RESTART:     return "reinicio pedido";
        case REASON_EXCEPTION_RST:    return "error";
        case REASON_WDT_RST:
        case REASON_SOFT_WDT_RST:     return "cuelgue";
        case REASON_EXT_SYS_RST:      return "boton reset";
        case REASON_DEEP_SLEEP_AWAKE: return "despertar";
        default:                      return "desconocido";
    }
}

// Sin contador en el ESP8266 (su memoria RTC ya la usa la actualización remota)
uint16_t ppcCountBoot() { return 0; }
uint16_t ppcBootCount() { return 0; }

// En el ESP8266 el arranque de la radio queda como siempre: la red propia
// prendida desde el arranque
uint8_t ppcUnexpectedStreak() { return 0; }
void ppcMarkStable() {}
ppc::StartPlan ppcStartPlan(bool) {
    return ppc::StartPolicy::plan(ppc::ResetKind::Person, 0, false);
}
#endif
