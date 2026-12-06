#ifndef IRRIGATION_LOG_STORAGE_H
#define IRRIGATION_LOG_STORAGE_H

#include "core/IrrigationJournal.h"

// El registro de riegos en la memoria de la placa: /irrigation-log.json
// (formato en core/JournalJson.h). Se guarda al abrir y al cerrar la válvula:
// un riego sobrevive a un reinicio y a un corte de luz.
class IrrigationLogStorage {
public:
    // false si no hay archivo o no se entiende: el registro queda como estaba
    static bool load(irrigation::Journal& out);
    static bool save(const irrigation::Journal& journal);
};

#endif
