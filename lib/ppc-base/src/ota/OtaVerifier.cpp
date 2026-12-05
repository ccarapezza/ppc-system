#if defined(ESP8266)  // la OTA del ESP32 es otra: ver OtaServiceEsp32.cpp
#include "OtaVerifier.h"
#include "ota_trust.h"
#include <StackThunk.h>
#include <bearssl/bearssl_ec.h>

// Corre en el segundo stack: la verificación EC no entra en el principal (4 KB)
extern "C" __attribute__((noinline, used)) uint32_t ppc_ota_ec_verify(
    unsigned char* point, const void* hash, const void* signature) {
    br_ec_public_key key;
    key.curve = BR_EC_secp256r1;
    key.q = point;
    key.qlen = 65;
    return br_ecdsa_vrfy_raw_get_default()(br_ec_get_default(), hash, 32, &key, signature, 64);
}
make_stack_thunk(ppc_ota_ec_verify);
extern "C" uint32_t thunk_ppc_ota_ec_verify(unsigned char* point, const void* hash, const void* signature);

namespace ota {

OtaVerifier::OtaVerifier() { stack_thunk_add_ref(); }
OtaVerifier::~OtaVerifier() { stack_thunk_del_ref(); }

static bool verifyWith(const uint8_t* pointInFlash, const void* hash, const void* signature) {
    ESP.wdtFeed();
    yield();
    unsigned char point[65];
    memcpy_P(point, pointInFlash, sizeof(point));
    return thunk_ppc_ota_ec_verify(point, hash, signature) == 1;
}

bool OtaVerifier::verify(UpdaterHashClass* hash, const void* signature, uint32_t len) {
    if (!hash || !signature || len != length() || hash->len() != 32) return false;
    return verifyWith(OTA_SIGN_PRIMARY, hash->hash(), signature)
        || verifyWith(OTA_SIGN_BACKUP, hash->hash(), signature);
}

}  // namespace ota
#endif  // ESP8266
