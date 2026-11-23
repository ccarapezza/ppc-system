#include "TlsTrust.h"
#include <umm_malloc/umm_heap_select.h>
#include "ota/ota_trust.h"

// scripts/firmware_identity.py la toma del último commit
#ifndef PPC_BUILD_EPOCH
#define PPC_BUILD_EPOCH 1763000000
#endif

namespace tlsTrust {

const BearSSL::X509List& authority() {
    static const BearSSL::X509List* list = [] {
        HeapSelectIram iram;  // se lee poco: va a la memoria extra
        return new BearSSL::X509List(OTA_CA_PEM);
    }();
    return *list;
}

void startClock() {
    static bool started = false;
    if (started) return;
    started = true;
    configTime(0, 0, "pool.ntp.org", "time.cloudflare.com");
}

time_t now() {
    time_t t = time(nullptr);
    return t > PPC_BUILD_EPOCH ? t : (time_t)PPC_BUILD_EPOCH;
}

}  // namespace tlsTrust
