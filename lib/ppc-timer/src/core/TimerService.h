#ifndef TIMER_SERVICE_H
#define TIMER_SERVICE_H

#include <Arduino.h>
#include <functional>
#include "OutputPolicy.h"
#include "ports/RelayPort.h"

class AlarmsManager;  // forward-declare

// Use-case: orchestrates relay control and alarm scheduling.
// Depends ONLY on ports (RelayPort) and domain classes (AlarmsManager).
class TimerService {
public:
    TimerService(RelayPort& relay, AlarmsManager& alarms);

    // Relay control
    bool setRelay(int channel, bool state);
    bool getRelayState(int channel) const;
    int  getRelayPin(int channel) const;
    int  relayCount() const;

    // Restore last manually-commanded output states from flash (called at setup)
    void restoreOutputStates();

    // Salidas que no se guardan encendidas ni se vuelven a encender al
    // arrancar (un bit por canal). Para una electroválvula: después de un
    // reinicio tiene que quedar cerrada, pase lo que pase.
    void setVolatileMask(uint32_t mask) { _volatileMask = mask; }
    bool isVolatile(int channel) const { return output_policy::isVolatile(_volatileMask, channel); }

    // Avisa cada vez que una salida cambia de estado: canal, estado nuevo y
    // si la conmutó un horario (true) o una orden (false)
    typedef std::function<void(int channel, bool state, bool scheduled)> OutputListener;
    void setOutputListener(OutputListener listener) { _listener = listener; }

    // El relé que usan los horarios: conmuta igual, pero queda avisado que
    // fue un horario
    RelayPort& scheduledRelay() { return _scheduled; }

    // Alarm delegation
    int  addAlarm(const char* name, int hour, int minute, int channel, bool state);
    int  addAlarmPair(const char* name, int onH, int onM, int offH, int offM,
                      int channel, const bool days[7]);
    bool enableAlarm(const char* name, bool enabled);
    bool setAlarmDays(const char* name, const bool days[7]);
    String getAlarmsJson() const;

    // Called from loop — ticks the alarm scheduler
    void tick();

private:
    class ScheduledRelay : public RelayPort {
    public:
        explicit ScheduledRelay(TimerService& owner) : _owner(owner) {}
        void setState(int channel, bool on) override { _owner.applyScheduled(channel, on); }
        bool getState(int channel) const override { return _owner._relay.getState(channel); }
        int  getPin(int channel) const override { return _owner._relay.getPin(channel); }
        int  channelCount() const override { return _owner._relay.channelCount(); }
    private:
        TimerService& _owner;
    };

    void persistOutputStates();
    void applyScheduled(int channel, bool state);

    RelayPort& _relay;
    AlarmsManager& _alarms;
    ScheduledRelay _scheduled;
    OutputListener _listener;
    uint32_t _volatileMask = 0;
};

#endif
