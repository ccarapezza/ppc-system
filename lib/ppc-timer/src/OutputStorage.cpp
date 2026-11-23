#include "OutputStorage.h"
#include "Log.h"

extern Log logger;

const char* OutputStorage::OUTPUTS_FILE = "/outputs.json";
const size_t OutputStorage::MAX_JSON_SIZE = 512;

bool OutputStorage::saveStates(const std::vector<bool>& states) {
    if (!LittleFS.begin()) {
        logger.logf_P(LOG_ERR, PSTR("Failed to initialize LittleFS for OutputStorage"));
        return false;
    }

    JsonDocument doc;
    JsonArray arr = doc["states"].to<JsonArray>();
    for (bool s : states) {
        arr.add(s ? 1 : 0);
    }

    File file = LittleFS.open(OUTPUTS_FILE, "w");
    if (!file) {
        logger.logf_P(LOG_ERR, PSTR("Failed to open outputs file for writing"));
        return false;
    }

    serializeJson(doc, file);
    file.close();
    return true;
}

bool OutputStorage::loadStates(std::vector<bool>& states) {
    if (!LittleFS.begin()) {
        logger.logf_P(LOG_ERR, PSTR("Failed to initialize LittleFS for OutputStorage"));
        return false;
    }

    if (!LittleFS.exists(OUTPUTS_FILE)) {
        return false;
    }

    File file = LittleFS.open(OUTPUTS_FILE, "r");
    if (!file) {
        logger.logf_P(LOG_ERR, PSTR("Failed to open outputs file for reading"));
        return false;
    }

    JsonDocument doc;
    DeserializationError error = deserializeJson(doc, file);
    file.close();

    if (error) {
        logger.logf_P(LOG_ERR, PSTR("Failed to parse outputs file: %s"), error.c_str());
        return false;
    }

    states.clear();
    for (JsonVariant v : doc["states"].as<JsonArray>()) {
        states.push_back(v.as<int>() != 0);
    }
    return true;
}

bool OutputStorage::deleteStates() {
    if (!LittleFS.begin()) {
        return false;
    }
    return LittleFS.remove(OUTPUTS_FILE);
}

bool OutputStorage::hasStates() {
    if (!LittleFS.begin()) {
        return false;
    }
    return LittleFS.exists(OUTPUTS_FILE);
}
