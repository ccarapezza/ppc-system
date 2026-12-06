#ifndef IRRIGATION_STORAGE_H
#define IRRIGATION_STORAGE_H

#include "core/IrrigationService.h"

// Ajustes del canal de riego (caudal del gotero y cantidad de goteros) en la
// memoria de la placa: /irrigation.json
class IrrigationStorage {
public:
    static bool load(irrigation::Config& out);
    static bool save(const irrigation::Config& config);
};

#endif
