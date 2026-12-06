#include "IrrigationController.h"
#include <AsyncJson.h>
#include <ESPAsyncWebServer.h>
#include "IrrigationModule.h"
#include "core/JournalJson.h"

using namespace irrigation;

void fillIrrigationStatus(JsonObject out, const IrrigationStatus& s) {
    out["channel"] = s.channel;
    out["active"] = s.active;
    out["total"] = s.total;
    out["remaining"] = s.remaining;
    out["elapsed"] = s.elapsed;
    out["lph"] = s.config.lph;
    out["drippers"] = s.config.drippers;
    out["maxSeconds"] = IrrigationService::MAX_SECONDS;
    JsonObject last = out["last"].to<JsonObject>();
    last["planned"] = s.last.planned;
    last["elapsed"] = s.last.elapsed;
    last["result"] = resultName(s.last.result);
    if (s.last.at) last["at"] = s.last.at;
    if (s.last.seq) {
        last["seq"] = s.last.seq;
        last["mode"] = modeName(s.last.mode);
        last["source"] = sourceName(s.last.source);
    }
}

static void reply(AsyncWebServerRequest* request, IrrigationModule& module, bool success, const char* message) {
    auto* response = new AsyncJsonResponse();
    JsonObject root = response->getRoot().to<JsonObject>();
    root["success"] = success;
    if (message && *message) root["message"] = message;
    fillIrrigationStatus(root["irrigation"].to<JsonObject>(), module.status());
    response->setLength();
    request->send(response);
}

void registerIrrigationRoutes(AsyncWebServer& server, IrrigationModule& module) {
    server.on("/irrigation/start", HTTP_POST, [&module](AsyncWebServerRequest* request) {
        StartError error;
        if (request->hasParam("ml", true)) {
            error = module.startMl(request->getParam("ml", true)->value().toFloat());
        } else if (request->hasParam("seconds", true)) {
            long seconds = request->getParam("seconds", true)->value().toInt();
            error = seconds > 0 ? module.start((uint32_t)seconds) : StartError::BadDuration;
        } else {
            return reply(request, module, false, "Falta seconds o ml");
        }
        reply(request, module, error == StartError::None, startErrorText(error));
    });

    server.on("/irrigation/stop", HTTP_POST, [&module](AsyncWebServerRequest* request) {
        bool stopped = module.stop();
        reply(request, module, stopped, stopped ? "" : "No hay ningun riego en curso");
    });

    server.on("/irrigation/config", HTTP_POST, [&module](AsyncWebServerRequest* request) {
        bool any = false, ok = true;
        if (request->hasParam("lph", true)) {
            any = true;
            ok = module.setFlow(request->getParam("lph", true)->value().toFloat()) && ok;
        }
        if (request->hasParam("drippers", true)) {
            any = true;
            long count = request->getParam("drippers", true)->value().toInt();
            ok = count > 0 && module.setDrippers((uint32_t)count) && ok;
        }
        if (!any) return reply(request, module, false, "Falta lph o drippers");
        reply(request, module, ok, ok ? "" : "Valor fuera de rango (caudal 0.1 a 100 L/h, goteros 1 a 1000)");
    });

    // Antes que /irrigation: el servidor compara por prefijo
    server.on("/irrigation/log", HTTP_GET, [&module](AsyncWebServerRequest* request) {
        Journal journal = module.journal();
        auto* response = new AsyncJsonResponse();
        JsonObject root = response->getRoot().to<JsonObject>();
        if (journal.hasPending()) fillEvent(root["open"].to<JsonObject>(), journal.pending());
        JsonArray events = root["events"].to<JsonArray>();
        for (uint8_t i = 0; i < journal.count(); i++) {
            JsonObject item = events.add<JsonObject>();
            fillEvent(item, journal.at(i));
            item["sent"] = journal.at(i).sent;
        }
        response->setLength();
        request->send(response);
    });

    server.on("/irrigation", HTTP_GET, [&module](AsyncWebServerRequest* request) {
        auto* response = new AsyncJsonResponse();
        fillIrrigationStatus(response->getRoot().to<JsonObject>(), module.status());
        response->setLength();
        request->send(response);
    });
}
