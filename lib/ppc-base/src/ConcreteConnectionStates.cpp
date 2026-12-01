#include "ConcreteConnectionStates.h"
#include "PpcConnection.h"
#include <ESP8266WiFi.h>
#include "Log.h"

extern Log logger;

static const uint32_t RETRY_MS = 30000;

void Disconnected::loop(PpcConnection *connection)
{
    if(connection->getJob() == CONNECT){
        logger.logf_P(LOG_INFO, PSTR("Connecting to %s"), connection->getSSID());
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
        logger.logf_P(LOG_INFO, PSTR("Connected to %s"), connection->getSSID());
        connection->setState(Connected::getInstance());
    }
    if(WiFi.status() == WL_CONNECT_FAILED || WiFi.status() == WL_NO_SSID_AVAIL || WiFi.status() == WL_CONNECTION_LOST || WiFi.status() == WL_WRONG_PASSWORD){
        logger.logf_P(LOG_INFO, PSTR("Connection failed to %s"), connection->getSSID());
        connection->pauseStation();
        connection->setState(Disconnected::getInstance());
    }
}

ConnectionState &Connecting::getInstance()
{
    logger.logf_P(LOG_INFO, PSTR("ConnectionState: CONNECTING"));
    static Connecting instance;
    return instance;
}

void Connected::loop(PpcConnection *connection)
{
    if(connection->getJob() == DISCONNECT){
        logger.logf_P(LOG_INFO, PSTR("Disconnecting from %s"), connection->getSSID());
        connection->setJob(NONE);
        connection->disconnect();
        connection->setState(Disconnected::getInstance());
    }
    if(WiFi.status() != WL_CONNECTED){
        logger.logf_P(LOG_INFO, PSTR("Connection lost"));
        connection->setState(Disconnected::getInstance());
    }
    if(connection->getJob() == CONNECT){
        logger.logf_P(LOG_INFO, PSTR("Disconnecting from %s to connect to new network"), connection->getSSID());
        connection->setState(Disconnected::getInstance());
    }
}

ConnectionState &Connected::getInstance()
{
    logger.logf_P(LOG_INFO, PSTR("ConnectionState: CONNECTED"));
    static Connected instance;
    return instance;
}