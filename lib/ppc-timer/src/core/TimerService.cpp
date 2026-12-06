#include "TimerService.h"
#include "AlarmsManager.h"
#include "OutputStorage.h"

TimerService::TimerService(RelayPort& relay, AlarmsManager& alarms)
    : _relay(relay), _alarms(alarms), _scheduled(*this) {}

bool TimerService::setRelay(int channel, bool state) {
    if (channel < 0 || channel >= _relay.channelCount()) return false;
    bool changed = (_relay.getState(channel) != state);
    _relay.setState(channel, state);
    if (changed) {
        // Una salida volatil no cambia lo guardado: siempre figura apagada
        if (output_policy::changeIsSaved(_volatileMask, channel)) persistOutputStates();
        if (_listener) _listener(channel, state, false);
    }
    return true;
}

// Lo que conmuta un horario: no se guarda (el horario lo repite solo)
void TimerService::applyScheduled(int channel, bool state) {
    if (channel < 0 || channel >= _relay.channelCount()) return;
    bool changed = (_relay.getState(channel) != state);
    _relay.setState(channel, state);
    if (changed && _listener) _listener(channel, state, true);
}

// Guarda el estado actual de todas las salidas. Solo se llama desde setRelay
// (comandos manuales por HTTP/MQTT); las alarmas ejecutan por su propio camino
// y no pasan por aca. Las salidas volatiles se guardan siempre apagadas: si
// estan encendidas es por algo que no debe sobrevivir a un reinicio (un riego).
void TimerService::persistOutputStates() {
    std::vector<bool> states;
    for (int i = 0; i < _relay.channelCount(); i++) {
        states.push_back(output_policy::stateToSave(_volatileMask, i, _relay.getState(i)));
    }
    OutputStorage::saveStates(states);
}

void TimerService::restoreOutputStates() {
    std::vector<bool> states;
    if (!OutputStorage::loadStates(states)) return;
    int count = _relay.channelCount();
    if ((int)states.size() < count) count = states.size();
    for (int i = 0; i < count; i++) {
        // Solo re-encender lo que estaba ON: OFF ya es el estado de arranque.
        // Una salida volatil nunca se vuelve a encender sola.
        if (output_policy::shouldRestore(_volatileMask, i, states[i])) {
            _relay.setState(i, true);
        }
    }
}

bool TimerService::getRelayState(int channel) const {
    if (channel < 0 || channel >= _relay.channelCount()) return false;
    return _relay.getState(channel);
}

int TimerService::getRelayPin(int channel) const {
    return _relay.getPin(channel);
}

int TimerService::relayCount() const {
    return _relay.channelCount();
}

int TimerService::addAlarm(const char* name, int hour, int minute,
                           int channel, bool state) {
    std::function<void(int)> exec = [this, channel, state](int) {
        applyScheduled(channel, state);
    };
    std::vector<int> extra = {channel + 1, state ? 1 : 0}; // 1-based for storage compat
    return _alarms.addAlarm(String(name), hour, minute, exec, extra);
}

int TimerService::addAlarmPair(const char* name, int onH, int onM,
                               int offH, int offM, int channel,
                               const bool days[7]) {
    String base(name);
    addAlarm((base + "_ON").c_str(), onH, onM, channel, true);
    int count = addAlarm((base + "_OFF").c_str(), offH, offM, channel, false);
    if (days) {
        _alarms.setAlarmDays(base + "_ON", const_cast<bool*>(days));
        _alarms.setAlarmDays(base + "_OFF", const_cast<bool*>(days));
    }
    return count;
}

bool TimerService::enableAlarm(const char* name, bool enabled) {
    return _alarms.enableAlarm(String(name), enabled);
}

bool TimerService::setAlarmDays(const char* name, const bool days[7]) {
    return _alarms.setAlarmDays(String(name), const_cast<bool*>(days));
}

String TimerService::getAlarmsJson() const {
    return _alarms.getAlarms();
}

void TimerService::tick() {
    _alarms.alarmLoop();
}
