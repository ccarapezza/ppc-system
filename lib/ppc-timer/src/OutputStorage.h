#ifndef OUTPUT_STORAGE_H
#define OUTPUT_STORAGE_H

#include <Arduino.h>
#include <LittleFS.h>
#include "ArduinoJson.h"
#include <vector>

// Registro persistente del ultimo estado comandado manualmente de cada salida.
// Espejo de AlarmStorage: JSON plano en LittleFS.
class OutputStorage {
public:
    // Save all output states to flash
    static bool saveStates(const std::vector<bool>& states);

    // Load all output states from flash
    static bool loadStates(std::vector<bool>& states);

    // Delete saved states
    static bool deleteStates();

    // Check if states file exists
    static bool hasStates();

private:
    static const char* OUTPUTS_FILE;
    static const size_t MAX_JSON_SIZE;
};

#endif // OUTPUT_STORAGE_H
