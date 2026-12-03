#ifndef PPCCONNECTION_H
#define PPCCONNECTION_H

#include <vector>
#include <NetworkInfo.h>
#include <ConnectionState.h>

#define MIN_WIFI_CHANNEL      1
#define MAX_WIFI_CHANNEL      11


typedef enum {
    NONE,
    CONNECT,
    DISCONNECT,
} jobs_t;

struct ApInfo {
    String ssid;
    String ip;
};

// Forward declaration to resolve circular dependency/include
class ConnectionState;

class PpcConnection
{
public:
    PpcConnection();  // Constructor
    ~PpcConnection(); // Destructor
    void start();
    void run();
    void startAP();
    void stopAP();
    bool isApOn() const { return apOn; }
    void connectToNetwork(const char* ssid, const char* password/*, void(*func)()*/);
    void disconnectNetwork();
    void connectToNetworkSync(const char* ssid, const char* password);
    ApInfo getApInfo();
    String getSSID();

	//StateMachine
	inline ConnectionState* getCurrentState() const { return currentState; }
	void setState(ConnectionState& newState);
    inline jobs_t getJob() const { return job; }
    void setJob(jobs_t job);
    static std::vector<NetworkInfo> getNetworks(bool showHidden);

    void connect();
    // Deja de buscar la red guardada (ver Disconnected::loop)
    void pauseStation();
    bool hasNetwork() const;
    void disconnect();
private:
    bool apOn = false;
    //START - StateMachine
    ConnectionState* currentState;
    jobs_t job;
    //END - StateMachine
    static void printScanResult(int networksFound); // Declarar como estática
    void checkConnectionStatus();
    void checkConnection();
};

#endif // PPCCONNECTION_H
