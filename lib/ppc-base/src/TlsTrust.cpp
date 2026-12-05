#include "TlsTrust.h"
#if defined(ESP32)
#include <sys/time.h>
#else
#include <umm_malloc/umm_heap_select.h>
#endif
#include "ota/ota_trust.h"

// scripts/firmware_identity.py la toma del último commit
#ifndef PPC_BUILD_EPOCH
#define PPC_BUILD_EPOCH 1763000000
#endif

namespace tlsTrust {

#if defined(ESP32)
const char* authorityPem() { return OTA_CA_PEM; }
#else
const BearSSL::X509List& authority() {
    static const BearSSL::X509List* list = [] {
        HeapSelectIram iram;  // se lee poco: va a la memoria extra
        return new BearSSL::X509List(OTA_CA_PEM);
    }();
    return *list;
}
#endif

void startClock() {
    static bool started = false;
    if (started) return;
    started = true;
#if defined(ESP32)
    // mbedTLS valida las fechas del certificado con la hora del sistema: hasta
    // que llegue la de internet se usa la del firmware (ver now())
    if (time(nullptr) < (time_t)PPC_BUILD_EPOCH) {
        struct timeval tv = {(time_t)PPC_BUILD_EPOCH, 0};
        settimeofday(&tv, nullptr);
    }
#endif
    configTime(0, 0, "pool.ntp.org", "time.cloudflare.com");
}

time_t now() {
    time_t t = time(nullptr);
    return t > PPC_BUILD_EPOCH ? t : (time_t)PPC_BUILD_EPOCH;
}

}  // namespace tlsTrust
