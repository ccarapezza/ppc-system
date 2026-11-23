#ifndef PPC_OTA_FIRMWARE_ID_H
#define PPC_OTA_FIRMWARE_ID_H

// Identidad del firmware y decisión de si una actualización se puede instalar.
// Sin dependencias de Arduino: se prueba en la PC (pio test -e native).
//
// Cada binario lleva embebida la marca "PPCFW|<env>|<version>|". Como la
// firma cubre todo el binario, la marca no se puede falsificar: aunque en el
// servidor alguien asigne mal un firmware o cambie el nombre del archivo, la
// placa sólo instala el de su modelo y sólo si es más nuevo.
#include <stddef.h>
#include <stdint.h>
#include <string.h>

namespace ota {

struct FirmwareId {
    char env[24];      // p. ej. "ppc-board"
    char version[16];  // "1.2.3"
};

// "1.2.3" estricto: tres números, sin ceros de más ni sufijos
inline bool parseVersion(const char* s, uint32_t out[3]) {
    for (int part = 0; part < 3; part++) {
        if (*s < '0' || *s > '9') return false;
        if (*s == '0' && s[1] >= '0' && s[1] <= '9') return false;
        uint32_t value = 0;
        int digits = 0;
        while (*s >= '0' && *s <= '9') {
            if (++digits > 5) return false;
            value = value * 10 + (uint32_t)(*s++ - '0');
        }
        out[part] = value;
        if (*s != (part < 2 ? '.' : '\0')) return false;
        if (part < 2) s++;
    }
    return true;
}

// <0 si a<b, 0 si son iguales, >0 si a>b. Ambas tienen que ser válidas.
inline int compareVersions(const uint32_t a[3], const uint32_t b[3]) {
    for (int i = 0; i < 3; i++) {
        if (a[i] != b[i]) return a[i] < b[i] ? -1 : 1;
    }
    return 0;
}

enum class Verdict : uint8_t {
    Install,
    NoIdentity,     // el binario no trae marca (o es ambigua): no es nuestro
    WrongModel,     // firmware de otro modelo de placa
    NotNewer,       // misma versión o más vieja (evita reinstalar un bug viejo)
    BadVersion,
};

inline const char* verdictText(Verdict v) {
    switch (v) {
        case Verdict::Install:    return "ok";
        case Verdict::NoIdentity: return "el binario no tiene identidad PPC";
        case Verdict::WrongModel: return "firmware de otro modelo de placa";
        case Verdict::NotNewer:   return "la version no es mas nueva";
        default:                  return "version invalida";
    }
}

inline Verdict judge(const FirmwareId& running, const FirmwareId* candidate) {
    if (!candidate) return Verdict::NoIdentity;
    if (strcmp(running.env, candidate->env) != 0) return Verdict::WrongModel;
    uint32_t have[3], want[3];
    if (!parseVersion(running.version, have) || !parseVersion(candidate->version, want)) {
        return Verdict::BadVersion;
    }
    return compareVersions(want, have) > 0 ? Verdict::Install : Verdict::NotNewer;
}

// Busca la marca en un flujo de bytes que llega en trozos de cualquier tamaño.
class MarkerScanner {
public:
    void feed(const uint8_t* data, size_t len) {
        for (size_t i = 0; i < len; i++) feedByte((char)data[i]);
    }

    // La identidad, o nullptr si no hay marca o hay dos distintas
    const FirmwareId* identity() const { return (_found && !_ambiguous) ? &_id : nullptr; }

private:
    static const char* prefix() { return "PPCFW|"; }
    static const uint8_t PREFIX_LEN = 6;

    static bool allowed(char c, uint8_t field) {
        if (c >= '0' && c <= '9') return true;
        if (field == 0) return (c >= 'a' && c <= 'z') || c == '-';
        return c == '.';
    }

    void reset() { _matched = 0; _field = 0; _pos = 0; _capturing = false; }

    void feedByte(char c) {
        if (_capturing) {
            if (c == '|' && _pos > 0) {
                field()[_pos] = '\0';
                _pos = 0;
                if (++_field == 2) { accept(); reset(); }
                return;
            }
            size_t cap = _field == 0 ? sizeof(_tmp.env) : sizeof(_tmp.version);
            if (allowed(c, _field) && _pos + 1u < cap) { field()[_pos++] = c; return; }
            reset();  // no era una marca: seguir buscando desde este byte
        }
        // "PPCFW|": el único retroceso posible es por las dos P iniciales
        while (_matched > 0 && c != prefix()[_matched]) _matched = (_matched == 2) ? 1 : 0;
        if (c == prefix()[_matched]) _matched++;
        if (_matched == PREFIX_LEN) { _matched = 0; _field = 0; _pos = 0; _capturing = true; }
    }

    char* field() { return _field == 0 ? _tmp.env : _tmp.version; }

    void accept() {
        if (!_found) { _id = _tmp; _found = true; return; }
        if (strcmp(_id.env, _tmp.env) != 0 || strcmp(_id.version, _tmp.version) != 0) _ambiguous = true;
    }

    FirmwareId _id{};
    FirmwareId _tmp{};
    bool _found = false;
    bool _ambiguous = false;
    bool _capturing = false;
    uint8_t _matched = 0;
    uint8_t _field = 0;
    uint8_t _pos = 0;
};

}  // namespace ota

#endif
