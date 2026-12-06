#include "ThmMqttAdapter.h"
#include "core/ThmService.h"
#include "core/ThmReport.h"
#include "core/VpdCalculator.h"
#include "MqttClient.h"
#include "Clock.h"
#include "Log.h"
#include "ArduinoJson.h"

ThmMqttAdapter::ThmMqttAdapter(ThmService& svc, MqttClient& mqtt,
                               Log& log, const char* deviceId)
    : _svc(svc), _mqtt(mqtt), _log(log), _deviceId(deviceId) {}

void ThmMqttAdapter::handleMessage(const String& topic, const String& message) {
    int lastSlash = topic.lastIndexOf('/');
    if (lastSlash == -1) return;
    String action = topic.substring(lastSlash + 1);

    if (action == "request_info") {
        publishDeviceInfo();
    }
}

void ThmMqttAdapter::publishDeviceInfo() {
    DynamicJsonDocument doc(512);

    // Con el sensor en falla no van lecturas: ver core/ThmReport.h
    thm::fillReport(doc.to<JsonObject>(), _svc.sensorOk(), _svc.temperature(), _svc.humidity(),
                    _svc.vpd(), VpdCalculator::stageName(_svc.vpdStage()));

    Clock& clock = Clock::getInstance();
    doc["time"]["time"] = clock.getCurrentDate();

    String payload;
    serializeJson(doc, payload);
    _mqtt.publish(("devices/" + _deviceId + "/info").c_str(), payload.c_str());
    _log.logf_P(LOG_INFO, PSTR("Published THM device info to devices/%s/info"), _deviceId.c_str());
}
