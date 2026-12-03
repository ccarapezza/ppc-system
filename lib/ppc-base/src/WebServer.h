#ifndef WEBSERVER_H
#define WEBSERVER_H

// Forward-declare to avoid pulling ESPAsyncWebServer.h (with its
// strict include-order requirements) into every translation unit.
class AsyncWebServer;

#include <functional>
#include <vector>
#include "PpcConnection.h"

// Called before startServer() to register device-specific HTTP routes
void setDeviceRouteHandler(std::function<void(AsyncWebServer&)> handler);

// Called before startServer() to register additional SPA client-side routes (served as index.html)
void setDeviceSpaRoutes(std::initializer_list<const char*> routes);
void setDeviceSpaRoutes(const char** routes, int count);

void startServer(PpcConnection *ppcConnection);

// Alguien está usando la página de la placa: hubo un pedido en los últimos
// 30 segundos (PPC_LOCAL_WEB_HOLD_MS), o un celular acaba de entrar a su red.
// La página pide varios archivos a la vez y necesita la memoria que ocupa la
// nube (TLS). Las pruebas de internet del celular no cuentan.
bool localWebInUse();
// Tiempo desde el último pedido a la página (UINT32_MAX si nunca hubo)
uint32_t localWebIdleMs();
void loopServer();

#endif
