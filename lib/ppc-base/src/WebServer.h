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

// Alguien está usando la página de la placa: hay un celular conectado a su
// Wi-Fi propio, o hubo un pedido en los últimos 30 segundos (PPC_LOCAL_WEB_HOLD_MS). La página pide
// varios archivos a la vez y necesita la memoria que ocupa la nube (TLS).
bool localWebInUse();
void loopServer();

#endif
