#ifndef IRRIGATION_SERVICE_H
#define IRRIGATION_SERVICE_H

// El pulso de riego de un canal: abre la válvula, cuenta el tiempo y la cierra.
// Sin dependencias de Arduino: se prueba en la PC (pio test -e native).
//
// Reglas (docs/riego/spec-1.4.md y spec-1.5.md):
// - de 1 s a MAX_SECONDS, un pulso por vez;
// - no arranca si la salida ya está encendida a mano;
// - si alguien apaga la salida por otro lado, el pulso termina ahí;
// - el estado "abierta" no se guarda en ningún lado: un reinicio la cierra;
// - cada vez que se abre la válvula queda un evento en el registro, también
//   cuando la encienden por fuera de acá (el interruptor de la salida, un
//   horario): eso es una apertura "directa", sin tiempo de corte.
#include <stdint.h>
#include "Dosing.h"
#include "IrrigationJournal.h"
#include "ports/ValvePort.h"

namespace irrigation {

enum class StartError : uint8_t { None, Busy, OutputOn, BadDuration };

// Para mostrarle a quien pidió el riego
inline const char* startErrorText(StartError e) {
    switch (e) {
        case StartError::Busy:        return "Ya hay un riego en curso";
        case StartError::OutputOn:    return "La valvula ya esta abierta: apaga la salida antes de regar";
        case StartError::BadDuration: return "La duracion tiene que estar entre 1 segundo y 60 minutos";
        default:                      return "";
    }
}

struct Config {
    float lph = 4.0f;       // caudal de cada gotero, L/h
    uint16_t drippers = 1;  // goteros del canal
};

// El último riego es el último evento del registro
typedef Event LastPulse;

// Lo que se sabe, por fuera del registro, de un riego que quedó sin cerrar
// cuando la placa se reinició (memoria que sobrevive al reinicio)
struct RestartMark {
    uint32_t seq = 0;      // 0 = no hay marca
    uint32_t elapsed = 0;  // segundos que llevaba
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
    StartError start(uint32_t seconds, uint32_t nowMs, uint32_t epoch, Source source = Source::Manual) {
        if (_active) return StartError::Busy;
        if (seconds < 1 || seconds > MAX_SECONDS) return StartError::BadDuration;
        syncDirect(nowMs, epoch);  // que el registro esté al día con la salida
        if (_valve.isOpen()) return StartError::OutputOn;
        _active = true;
        _guardClosed = false;
        _total = seconds;
        _startMs = nowMs;
        _startEpoch = epoch;
        _journal.open(Mode::Pulse, source, seconds, epoch, _config.lph, _config.drippers);
        _valve.open();
        _revision++;
        return StartError::None;
    }

    // Por cantidad: mL por gotero, con el caudal de los ajustes
    StartError startMl(float ml, uint32_t nowMs, uint32_t epoch, Source source = Source::Manual) {
        uint32_t seconds = Dosing::secondsForMl(ml, _config.lph);
        if (seconds == 0) return StartError::BadDuration;
        return start(seconds, nowMs, epoch, source);
    }

    // Corta el pulso. false si no había ninguno.
    bool stop(uint32_t nowMs) {
        if (!_active) return false;
        uint32_t done = elapsed(nowMs);
        _valve.close();
        finish(Result::Stopped, done);
        return true;
    }

    // Llamar seguido desde el programa principal. epoch: hora actual, 0 si no
    // se sabe (hace falta para anotar una apertura directa).
    void tick(uint32_t nowMs, uint32_t epoch = 0) {
        if (!_active) {
            syncDirect(nowMs, epoch);
        } else if (_guardClosed) {
            finish(Result::Guard, _total);
        } else if (!_valve.isOpen()) {
            finish(Result::Interrupted, elapsed(nowMs));
        } else if (nowMs - _startMs >= _total * 1000UL) {
            _valve.close();
            finish(Result::Ok, _total);
        } else {
            _journal.progress(elapsed(nowMs));
        }
        _hinted = false;  // el aviso de origen vale sólo hasta acá
    }

    // Quien enciende la salida por fuera de acá avisa de dónde vino la orden.
    // Vale para la apertura que se detecte en el próximo tick(); sin aviso se
    // anota como manual.
    void hintSource(Source source) {
        _hint = source;
        _hinted = true;
    }

    // El guardián: lo llama un temporizador aparte cuando pasó el fin previsto
    // más GUARD_MARGIN_MS. Hace lo mínimo, porque corre fuera del programa
    // principal: cierra y deja avisado; tick() anota el resultado.
    void guardExpired() {
        if (!_active || !_valve.isOpen()) return;
        _valve.close();
        _guardClosed = true;
    }

    // Al arrancar la placa, con el registro ya cargado: si quedó un riego sin
    // cerrar, lo cierra como "restart" con lo que se sepa de cuánto llevaba.
    // true si había uno.
    bool recoverRestart(const RestartMark& mark) {
        if (!_journal.hasPending()) return false;
        const Event& open = _journal.pending();
        uint32_t done = open.elapsed;
        if (mark.seq == open.seq && mark.elapsed > done) done = mark.elapsed;
        if (open.mode == Mode::Pulse && done > open.planned) done = open.planned;
        _journal.close(Result::Restart, done);
        _revision++;
        return true;
    }

    bool active() const { return _active; }
    // La válvula está abierta sin tiempo de corte (ya anotada en el registro)
    bool directOpen() const { return _direct; }
    uint32_t total() const { return _active ? _total : 0; }
    uint32_t startEpoch() const { return _active ? _startEpoch : 0; }

    uint32_t elapsed(uint32_t nowMs) const {
        if (!_active) return 0;
        uint32_t seconds = (nowMs - _startMs) / 1000UL;
        return seconds > _total ? _total : seconds;
    }

    uint32_t remaining(uint32_t nowMs) const { return _active ? _total - elapsed(nowMs) : 0; }

    const LastPulse& last() const { return _journal.last(); }

    Journal& journal() { return _journal; }
    const Journal& journal() const { return _journal; }

    // Cambia cada vez que cambia algo que hay que avisar (pulso o ajustes)
    uint32_t revision() const { return _revision; }

private:
    void finish(Result result, uint32_t elapsedSeconds) {
        _journal.close(result, elapsedSeconds);
        _active = false;
        _guardClosed = false;
        _revision++;
    }

    // Sin pulso en curso: mira si la válvula se abrió o se cerró por fuera
    void syncDirect(uint32_t nowMs, uint32_t epoch) {
        bool open = _valve.isOpen();
        if (_direct && !open) {
            _journal.close(Result::Ok, (nowMs - _startMs) / 1000UL);
            _direct = false;
            _revision++;
        } else if (!_direct && open) {
            _direct = true;
            _startMs = nowMs;
            _startEpoch = epoch;
            _journal.open(Mode::Direct, _hinted ? _hint : Source::Manual, 0, epoch, _config.lph, _config.drippers);
            _revision++;
        } else if (_direct) {
            _journal.progress((nowMs - _startMs) / 1000UL);
        }
    }

    ValvePort& _valve;
    Config _config;
    Journal _journal;
    bool _active = false;
    bool _direct = false;
    bool _hinted = false;
    Source _hint = Source::Manual;
    volatile bool _guardClosed = false;
    uint32_t _total = 0;
    uint32_t _startMs = 0;
    uint32_t _startEpoch = 0;
    uint32_t _revision = 0;
};

}  // namespace irrigation

#endif
