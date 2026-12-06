#include "ConcreteConnectionStates.h"
#include "PpcConnection.h"
#include "Platform.h"
#include "Log.h"

extern Log logger;

static const uint32_t RETRY_MS = 30000;

#if defined(ESP32)
// En el ESP32 el estado no sirve para decidir que falló: WiFi.begin() no lo
// limpia (queda el del intento anterior) y el primer intento suele dar un
// error pasajero que el propio núcleo reintenta. Se espera hasta un plazo.
static const uint32_t CONNECT_TIMEOUT_MS = 20000;
static uint32_t connectingSince = 0;
volatile uint8_t ppcLastDisconnectReason = 0;
volatile uint16_t ppcWifiDrops = 0;
volatile bool ppcWifiWasUp = false;
#endif

void Disconnected::loop(PpcConnection *connection)
{
    if(connection->getJob() == CONNECT){
        logger.logf_P(LOG_INFO, PSTR("Connecting to %s"), connection->getSSID().c_str());
        connection->setJob(NONE);
        connection->connect();
        connection->setState(Connecting::getInstance());
        return;
    }
    // Volvió sola (corte breve del router)
    if (WiFi.status() == WL_CONNECTED) {
        connection->setState(Connected::getInstance());
        return;
    }
    // Reintento con la red guardada, salvo que alguien esté usando la red de
    // la placa: buscar redes le corta la página (ver PpcConnection::pauseStation)
    static uint32_t lastRetry = 0;
    if (connection->hasNetwork() && millis() - lastRetry >= RETRY_MS) {
        lastRetry = millis();
        if (WiFi.softAPgetStationNum() == 0) {
            connection->connect();
            connection->setState(Connecting::getInstance());
        }
    }
}

ConnectionState &Disconnected::getInstance()
{
    logger.logf_P(LOG_INFO, PSTR("ConnectionState: DISCONNECTED"));
    static Disconnected instance;
    return instance;
}

void Connecting::loop(PpcConnection *connection)
{
    if(WiFi.status() == WL_CONNECTED){
        logger.logf_P(LOG_INFO, PSTR("Connected to %s"), connection->getSSID().c_str());
        logger.logf_P(LOG_INFO, PSTR("IP: %s  (pagina: http://%s)"), WiFi.localIP().toString().c_str(), WiFi.localIP().toString().c_str());
        connection->setState(Connected::getInstance());
    }
#if defined(ESP32)
    else if (millis() - connectingSince >= CONNECT_TIMEOUT_MS) {
        uint8_t reason = ppcLastDisconnectReason;
        int8_t power = 0;
        esp_wifi_get_max_tx_power(&power);  // en cuartos de dBm
        logger.logf_P(LOG_INFO, PSTR("Connection failed: status %d, motivo %d %s, potencia %d"), (int)WiFi.status(), (int)reason,
                      WiFi.disconnectReasonName((wifi_err_reason_t)reason), (int)power);
#else
    if(WiFi.status() == WL_CONNECT_FAILED || WiFi.status() == WL_NO_SSID_AVAIL || WiFi.status() == WL_CONNECTION_LOST || ppcWrongPassword(WiFi.status())){
        logger.logf_P(LOG_INFO, PSTR("Connection failed to %s"), connection->getSSID().c_str());
#endif
        connection->pauseStation();
        connection->setState(Disconnected::getInstance());
    }
}

ConnectionState &Connecting::getInstance()
{
    logger.logf_P(LOG_INFO, PSTR("ConnectionState: CONNECTING"));
#if defined(ESP32)
    connectingSince = millis();
    ppcLastDisconnectReason = 0;
#endif
    static Connecting instance;
    return instance;
}

void Connected::loop(PpcConnection *connection)
{
    if(connection->getJob() == DISCONNECT){
        logger.logf_P(LOG_INFO, PSTR("Disconnecting from %s"), connection->getSSID().c_str());
        connection->setJob(NONE);
        connection->disconnect();
        connection->setState(Disconnected::getInstance());
    }
    if(WiFi.status() != WL_CONNECTED){
        logger.logf_P(LOG_INFO, PSTR("Connection lost"));
        connection->setState(Disconnected::getInstance());
    }
    if(connection->getJob() == CONNECT){
        logger.logf_P(LOG_INFO, PSTR("Disconnecting from %s to connect to new network"), connection->getSSID().c_str());
        connection->setState(Disconnected::getInstance());
    }
}

ConnectionState &Connected::getInstance()
{
    logger.logf_P(LOG_INFO, PSTR("ConnectionState: CONNECTED"));
    static Connected instance;
    return instance;
}