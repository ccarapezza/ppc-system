#ifndef PPC_OTA_VERIFIER_H
#define PPC_OTA_VERIFIER_H

#include <Arduino.h>
#include <Updater.h>
#include <WiFiClientSecure.h>

namespace ota {

// SHA-256 que alimenta el watchdog. El core calcula el hash del archivo y
// verifica la firma de corrido: a 80 MHz tardaba unos 2 s con las dos claves y
// una vez disparó el watchdog (3,2 s). Con esto y la CPU a 160 MHz se midió
// 0,66 s con una clave y 0,9 s con las dos, y no depende del tamaño.
class FeedingSha256 : public BearSSL::HashSHA256 {
public:
    void add(const void* data, uint32_t len) override {
        BearSSL::HashSHA256::add(data, len);
        if ((++_calls & 0x7f) == 0) ESP.wdtFeed();
    }

private:
    uint32_t _calls = 0;
};

// Verifica la firma ECDSA P-256 del firmware contra la clave principal o la de
// respaldo, llamando directo a BearSSL.
//
// No se usa el SigningVerifier del core: su lector de claves públicas EC pierde
// el primer byte del punto (0x04) y con la clave incompleta ninguna firma
// valida (core 3.1.2). Con RSA sí funciona, pero las firmas son más grandes.
class OtaVerifier : public UpdaterVerifyClass {
public:
    OtaVerifier();
    ~OtaVerifier();
    uint32_t length() override { return 64; }
    bool verify(UpdaterHashClass* hash, const void* signature, uint32_t len) override;
    OtaVerifier(const OtaVerifier&) = delete;
    OtaVerifier& operator=(const OtaVerifier&) = delete;
};

}  // namespace ota

#endif
