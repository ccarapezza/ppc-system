#ifndef IRRIGATION_CONTROLLER_H
#define IRRIGATION_CONTROLLER_H

#include <ArduinoJson.h>

class AsyncWebServer;
class IrrigationModule;
struct IrrigationStatus;

// El estado del riego como JSON: el mismo por HTTP y por MQTT
void fillIrrigationStatus(JsonObject out, const IrrigationStatus& status);

// Rutas HTTP de la página de la placa:
//   GET  /irrigation
//   GET  /irrigation/log     el registro de riegos
//   POST /irrigation/start   seconds | ml
//   POST /irrigation/stop
//   POST /irrigation/config  lph, drippers
void registerIrrigationRoutes(AsyncWebServer& server, IrrigationModule& module);

#endif
