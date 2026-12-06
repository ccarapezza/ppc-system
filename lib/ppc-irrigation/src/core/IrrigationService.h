#ifndef IRRIGATION_SERVICE_H
#define IRRIGATION_SERVICE_H

// El pulso de riego de un canal: abre la válvula, cuenta el tiempo y la cierra.
// Sin dependencias de Arduino: se prueba en la PC (pio test -e native).
//
// Reglas (docs/riego/spec-1.4.md):
// - de 1 s a MAX_SECONDS, un pulso por vez;
// - no arranca si la salida ya está encendida a mano;
// - si alguien apaga la salida por otro lado, el pulso termina ahí;
// - el estado "abierta" no se guarda en ningún lado: un reinicio la cierra.
#include <stdint.h>
#include "Dosing.h"
#include "ports/ValvePort.h"

namespace irrigation {

enum class Result : uint8_t {
    None,         // todavía no hubo ningún pulso
    Ok,           // terminó el tiempo pedido
    Stopped,      // lo cortaron con la orden de cortar
    Interrupted,  // apagaron la salida por otro lado
    Guard,        // lo cerró el guardián (el programa principal no llegó a tiempo)
    Restart,      // la placa se reinició en medio
};

inline const char* resultName(Result r) {
    switch (r) {
        case Result::Ok:          return "ok";
        case Result::Stopped:     return "stopped";
        case Result::Interrupted: return "interrupted";
        case Result::Guard:       return "guard";
        case Result::Restart:     return "restart";
        default:                  return "none";
    }
}

enum class StartError : uint8_t { None, Busy, OutputOn, BadDuration };

// Para mostrarle a quien pidió el riego
inline const char* startErrorText(StartError e) {
    switch (e) {
        case StartError::Busy:        return "Ya hay un riego en curso";
        case StartError::OutputOn:    return "La salida esta encendida a mano: apagala antes de regar";
        case StartError::BadDuration: return "La duracion tiene que estar entre 1 segundo y 60 minutos";
        default:                      return "";
    }
}

struct Config {
    float lph = 4.0f;       // caudal de cada gotero, L/h
    uint16_t drippers = 1;  // goteros del canal
};

struct LastPulse {
    uint32_t planned = 0;  // segundos pedidos
    uint32_t elapsed = 0;  // segundos que regó de verdad
    Result result = Result::None;
    uint32_t at = 0;       // inicio, época Unix (0 = la placa no tenía la hora)
};

class IrrigationService {
public:
    static const uint32_t MAX_SECONDS = 3600;
    static const uint16_t MAX_DRIPPERS = 1000;
    // El guardián actúa este tiempo después del fin previsto
    static const uint32_t GUARD_MARGIN_MS = 2000;
    static constexpr float MIN_LPH = 0.1f;
    static constexpr float MAX_LPH = 100.0f;

    explicit IrrigationService(ValvePort& valve) : _valve(valve) {}

    // ── Ajustes del canal ───────────────────────────────────────────────────
    const Config& config() const { return _config; }

    bool setFlow(float lph) {
        if (!(lph >= MIN_LPH) || !(lph <= MAX_LPH)) return false;
        if (lph != _config.lph) { _config.lph = lph; _revision++; }
        return true;
    }

    bool setDrippers(uint32_t count) {
        if (count < 1 || count > MAX_DRIPPERS) return false;
        if (count != _config.drippers) { _config.drippers = (uint16_t)count; _revision++; }
        return true;
    }

    // ── Pulso ───────────────────────────────────────────────────────────────
    // nowMs: reloj monótono (millis). epoch: hora actual, 0 si no se sabe.
    StartError start(uint32_t seconds, uint32_t nowMs, uint32_t epoch) {
        if (_active) return StartError::Busy;
        if (seconds < 1 || seconds > MAX_SECONDS) return StartError::BadDuration;
        if (_valve.isOpen()) return StartError::OutputOn;
        _active = true;
        _guardClosed = false;
        _total = seconds;
        _startMs = nowMs;
        _startEpoch = epoch;
        _valve.open();
        _revision++;
        return StartError::None;
    }

    // Por cantidad: mL por gotero, con el caudal de los ajustes
    StartError startMl(float ml, uint32_t nowMs, uint32_t epoch) {
        uint32_t seconds = Dosing::secondsForMl(ml, _config.lph);
        if (seconds == 0) return StartError::BadDuration;
        return start(seconds, nowMs, epoch);
    }

    // Corta el pulso. false si no había ninguno.
    bool stop(uint32_t nowMs) {
        if (!_active) return false;
        uint32_t done = elapsed(nowMs);
        _valve.close();
        finish(Result::Stopped, done);
        return true;
    }

    // Llamar seguido desde el programa principal
    void tick(uint32_t nowMs) {
        if (!_active) return;
        if (_guardClosed) {
            finish(Result::Guard, _total);
        } else if (!_valve.isOpen()) {
            finish(Result::Interrupted, elapsed(nowMs));
        } else if (nowMs - _startMs >= _total * 1000UL) {
            _valve.close();
            finish(Result::Ok, _total);
        }
    }

    // El guardián: lo llama un temporizador aparte cuando pasó el fin previsto
    // más GUARD_MARGIN_MS. Hace lo mínimo, porque corre fuera del programa
    // principal: cierra y deja avisado; tick() anota el resultado.
    void guardExpired() {
        if (!_active || !_valve.isOpen()) return;
        _valve.close();
        _guardClosed = true;
    }

    // Al arrancar la placa, si había quedado un pulso sin terminar
    void recordRestart(uint32_t planned, uint32_t elapsedSeconds, uint32_t epoch) {
        _last.planned = planned;
        _last.elapsed = elapsedSeconds > planned ? planned : elapsedSeconds;
        _last.result = Result::Restart;
        _last.at = epoch;
        _revision++;
    }

    bool active() const { return _active; }
    uint32_t total() const { return _active ? _total : 0; }
    uint32_t startEpoch() const { return _active ? _startEpoch : 0; }

    uint32_t elapsed(uint32_t nowMs) const {
        if (!_active) return 0;
        uint32_t seconds = (nowMs - _startMs) / 1000UL;
        return seconds > _total ? _total : seconds;
    }

    uint32_t remaining(uint32_t nowMs) const { return _active ? _total - elapsed(nowMs) : 0; }

    const LastPulse& last() const { return _last; }

    // Cambia cada vez que cambia algo que hay que avisar (pulso o ajustes)
    uint32_t revision() const { return _revision; }

private:
    void finish(Result result, uint32_t elapsedSeconds) {
        _last.planned = _total;
        _last.elapsed = elapsedSeconds;
        _last.result = result;
        _last.at = _startEpoch;
        _active = false;
        _guardClosed = false;
        _revision++;
    }

    ValvePort& _valve;
    Config _config;
    LastPulse _last;
    bool _active = false;
    volatile bool _guardClosed = false;
    uint32_t _total = 0;
    uint32_t _startMs = 0;
    uint32_t _startEpoch = 0;
    uint32_t _revision = 0;
};

}  // namespace irrigation

#endif
