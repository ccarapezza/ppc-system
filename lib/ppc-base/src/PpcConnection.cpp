#include <Arduino.h>
#include "Platform.h"
#include <vector>
#include <PpcConnection.h>
#include <NetworkInfo.h>
#include <ConcreteConnectionStates.h>
#include "Log.h"

extern Log logger;

String apName = "PPC-AP_" + String(ppcChipId());
const char* _apName = apName.c_str();

const char*   _apPassword           = "ppcbot123";

String _ssid = "";
String _pass = "";

IPAddress apIP(172, 217, 28, 15);
IPAddress netMsk(255, 255, 255, 0);

//void(*_jobcallback)()                = NULL;

PpcConnection::PpcConnection() {
    currentState = &Disconnected::getInstance();
}

PpcConnection::~PpcConnection() {
    // Destructor implementation (if needed)
}

void PpcConnection::setState(ConnectionState& newState) {
    currentState = &newState;
}

void PpcConnection::setJob(jobs_t job) {
    this->job = job;
}

void PpcConnection::start() {
    // Start implementation, por ejemplo, inicializar comunicación serie
    wl_status_t status = WiFi.status();
    logger.logf_P(LOG_INFO, PSTR("Initial status: %d"), status);
    WiFi.mode(WIFI_AP_STA);
}

String PpcConnection::getSSID() {
    return WiFi.SSID();
}

void PpcConnection::run() {
    currentState->loop(this);
}

void PpcConnection::disconnectNetwork() {
    logger.logf_P(LOG_INFO, PSTR("Enqueueing disconnect job"));
    setJob(DISCONNECT);
}

void PpcConnection::connectToNetwork(const char* ssid, const char* password/*, void(*func)()*/)
{
    // Nunca loguear la clave: sale por serie y por syslog en la red
    logger.logf_P(LOG_INFO, PSTR("Connecting to %s"), ssid);
    _ssid = ssid;
    _pass = password;
    //_jobcallback = func;
    job = CONNECT;
}

void PpcConnection::connect() {
    logger.logf_P(LOG_INFO, PSTR("Connecting to %s"), _ssid.c_str());
    WiFi.setAutoReconnect(true);
#if defined(ESP32)
    // Por defecto el ESP32 ignora las redes con seguridad WPA (anterior a
    // WPA2) y dice que no existen. El ESP8266 las acepta: se iguala.
    WiFi.setMinSecurity(WIFI_AUTH_WPA_PSK);
#endif
    WiFi.begin(_ssid.c_str(), _pass.c_str());
}

// Mientras busca una red que no está, el ESP8266 cambia de canal todo el
// tiempo y su propia red (PPC-AP_) casi no atiende: los celulares se conectan
// pero la página no carga. Al fallar se deja de buscar; Disconnected::loop
// reintenta cada tanto si no hay nadie usando la red de la placa.
void PpcConnection::pauseStation() {
    WiFi.setAutoReconnect(false);
    WiFi.disconnect(false);
}

bool PpcConnection::hasNetwork() const {
    return !_ssid.isEmpty();
}

void PpcConnection::disconnect() {
    logger.logf_P(LOG_INFO, PSTR("Disconnecting from %s"), _ssid.c_str());
    bool disconnected = WiFi.disconnect(false);
    _ssid = "";  // pedido por el usuario: no reintentar con esa red
    if (disconnected) {
        logger.logf_P(LOG_INFO, PSTR("Disconnected from %s"), _ssid.c_str());
    }
    else {
        logger.logf_P(LOG_ERR, PSTR("Error disconnecting from %s"), _ssid.c_str());
    }
}

void PpcConnection::startAP() {
    logger.logf_P(LOG_INFO, PSTR("Starting AP %s"), _apName);
    static int channel = 2;
    WiFi.softAPConfig(apIP, apIP, netMsk);
    WiFi.softAP(_apName, _apPassword, channel);
    apOn = true;
}

void PpcConnection::stopAP() {
    logger.logf_P(LOG_INFO, PSTR("Apago la red %s"), _apName);
    WiFi.softAPdisconnect(true);  // queda sólo la conexión a la red de la casa
    apOn = false;
}

ApInfo PpcConnection::getApInfo() {
    ApInfo apInfo;
    apInfo.ssid = WiFi.softAPSSID();
    apInfo.ip = WiFi.softAPIP().toString();
    return apInfo;
}

std::vector<NetworkInfo> PpcConnection::getNetworks(bool showHidden) {
    logger.logf_P(LOG_INFO, PSTR("Scanning networks"));
    int n = WiFi.scanNetworks(false, showHidden);
    std::vector<NetworkInfo> networks(n);

    for (int i = 0; i < n; i++) {
        networks[i].ssid = WiFi.SSID(i);
        networks[i].encryptionType = ppcEncryption(i);
        networks[i].RSSI = WiFi.RSSI(i);
        networks[i].BSSID = WiFi.BSSID(i);
        networks[i].channel = WiFi.channel(i);
        networks[i].isHidden = ppcIsHidden(i);
        logger.logf_P(LOG_INFO, PSTR("%d: %s, Ch:%d (%ddBm) %s %s"), i + 1, networks[i].ssid.c_str(), (int)networks[i].channel, (int)networks[i].RSSI, networks[i].encryptionType == 7 ? "open" : "", networks[i].isHidden ? "hidden" : "");
    }

    return networks;
}

void PpcConnection::connectToNetworkSync(const char* ssid, const char* password) {
    logger.logf_P(LOG_INFO, PSTR("Connecting to %s"), ssid);
    WiFi.begin(ssid, password);
    while (WiFi.status() != WL_CONNECTED) {
        delay(500);
        logger.logf_P(LOG_INFO, PSTR("."));
    }
    logger.logf_P(LOG_INFO, PSTR("Connected to %s , IP: %s\n"), ssid, WiFi.localIP().toString().c_str());

}