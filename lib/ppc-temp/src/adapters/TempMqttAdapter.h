#ifndef TEMP_MQTT_ADAPTER_H
#define TEMP_MQTT_ADAPTER_H

#include <Arduino.h>

class TempService;
class MqttClient;
class Log;

class TempMqttAdapter {
public:
    // tempKey/okKey: nombres de los campos en devices/<id>/info. Cuando la
    // placa tiene además un DHT22 (que publica "temperature"), la sonda tiene
    // que usar otros para no pisarlo en la nube.
    TempMqttAdapter(TempService& svc, MqttClient& mqtt, Log& log,
                    const char* deviceId,
                    const char* tempKey = "temperature",
                    const char* okKey = "sensorOk");

    void handleMessage(const String& topic, const String& message);
    void publishDeviceInfo();

private:
    TempService& _svc;
    MqttClient&  _mqtt;
    Log&         _log;
    String       _deviceId;
    const char*  _tempKey;
    const char*  _okKey;
};

#endif
