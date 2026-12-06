#ifndef IRRIGATION_JOURNAL_H
#define IRRIGATION_JOURNAL_H

// Registro de riegos de un canal: un evento por cada vez que se abre la
// válvula, sea un pulso o la salida encendida sin tiempo de corte.
// Sin dependencias de Arduino: se prueba en la PC (pio test -e native).
//
// Reglas (docs/riego/spec-1.5.md):
// - el evento se anota al abrir (queda "pendiente") y se completa al cerrar;
// - guarda los últimos CAPACITY eventos cerrados; el más viejo se pierde;
// - cada evento se manda a la nube SENDS veces, la segunda RESEND_MS después:
//   los mensajes salen sin acuse, y así uno perdido no deja un riego sin anotar;
// - quien guarda el registro mira revision(): cambia cuando hay algo nuevo.
#include <stdint.h>
#include "Dosing.h"

namespace irrigation {

enum class Result : uint8_t {
    None,         // todavía no terminó (o no hubo ningún riego)
    Ok,           // terminó el tiempo pedido, o cerraron la salida que estaba abierta a mano
    Stopped,      // lo cortaron con la orden de cortar
    Interrupted,  // apagaron la salida por otro lado en medio de un pulso
    Guard,        // lo cerró el guardián (el programa principal no llegó a tiempo)
    Restart,      // la placa se reinició o se quedó sin luz en medio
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

// Quién abrió la válvula
enum class Source : uint8_t {
    Manual,    // una orden: el botón de regar, el interruptor de la salida
    Schedule,  // un horario de la placa
};

inline const char* sourceName(Source s) { return s == Source::Schedule ? "schedule" : "manual"; }

// Cómo se abrió
enum class Mode : uint8_t {
    Pulse,   // un pulso: la placa la cierra sola
    Direct,  // la salida encendida, sin tiempo de corte
};

inline const char* modeName(Mode m) { return m == Mode::Direct ? "direct" : "pulse"; }

struct Event {
    uint32_t seq = 0;      // 1, 2, 3...; 0 = no hay evento
    uint32_t at = 0;       // inicio, época Unix (0 = la placa no tenía la hora)
    uint32_t planned = 0;  // segundos pedidos (0 en una apertura directa)
    uint32_t elapsed = 0;  // segundos que estuvo abierta
    float lph = 0;         // ajustes del canal en ese momento
    uint16_t drippers = 0;
    Mode mode = Mode::Pulse;
    Source source = Source::Manual;
    Result result = Result::None;  // None: sigue abierta
    uint8_t sent = 0;      // veces que salió hacia la nube

    // mL estimados por gotero
    float ml() const { return Dosing::mlForSeconds(elapsed, lph); }
};

class Journal {
public:
    static const uint8_t CAPACITY = 12;
    static const uint8_t SENDS = 2;
    static const uint32_t RESEND_MS = 300000;
    // Mientras está abierta, cada cuánto vale la pena guardar cuánto lleva
    // (para no perderlo todo si se corta la luz)
    static const uint32_t CHECKPOINT_SECONDS = 60;

    // ── Abrir y cerrar ──────────────────────────────────────────────────────
    // Anota que se abrió la válvula. Devuelve el número del evento.
    uint32_t open(Mode mode, Source source, uint32_t planned, uint32_t at, float lph, uint16_t drippers) {
        _pending = Event();
        _pending.seq = _nextSeq++;
        _pending.at = at;
        _pending.planned = planned;
        _pending.lph = lph;
        _pending.drippers = drippers;
        _pending.mode = mode;
        _pending.source = source;
        _checkpoint = 0;
        _revision++;
        return _pending.seq;
    }

    // Mientras sigue abierta: cuánto lleva
    void progress(uint32_t elapsed) {
        if (!_pending.seq) return;
        _pending.elapsed = elapsed;
        if (elapsed - _checkpoint >= CHECKPOINT_SECONDS) {
            _checkpoint = elapsed;
            _revision++;
        }
    }

    // Completa el evento pendiente. false si no había ninguno.
    bool close(Result result, uint32_t elapsed) {
        if (!_pending.seq) return false;
        _pending.result = result;
        _pending.elapsed = elapsed;
        _pending.sent = 0;
        if (_count == CAPACITY) {
            for (uint8_t i = 1; i < CAPACITY; i++) {
                _events[i - 1] = _events[i];
                _sentAtMs[i - 1] = _sentAtMs[i];
            }
            _count--;
        }
        _events[_count] = _pending;
        _sentAtMs[_count] = 0;
        _count++;
        _pending = Event();
        _revision++;
        return true;
    }

    bool hasPending() const { return _pending.seq != 0; }
    const Event& pending() const { return _pending; }

    // ── Leer ────────────────────────────────────────────────────────────────
    uint8_t count() const { return _count; }
    // 0 = el más viejo
    const Event& at(uint8_t index) const { return index < _count ? _events[index] : _none; }
    // El último que se cerró (seq 0 si no hubo ninguno)
    const Event& last() const { return _count ? _events[_count - 1] : _none; }
    uint32_t nextSeq() const { return _nextSeq; }
    uint32_t revision() const { return _revision; }

    // ── Mandar a la nube ────────────────────────────────────────────────────
    // El evento que toca mandar ahora, o nullptr. Primero los más viejos.
    const Event* nextToSend(uint32_t nowMs) const {
        for (uint8_t i = 0; i < _count; i++) {
            if (_events[i].sent == 0) return &_events[i];
            if (_events[i].sent < SENDS && nowMs - _sentAtMs[i] >= RESEND_MS) return &_events[i];
        }
        return nullptr;
    }

    void markSent(uint32_t seq, uint32_t nowMs) {
        for (uint8_t i = 0; i < _count; i++) {
            if (_events[i].seq != seq) continue;
            if (_events[i].sent < SENDS) _events[i].sent++;
            _sentAtMs[i] = nowMs;
            _revision++;
            return;
        }
    }

    // ── Recuperar lo guardado ───────────────────────────────────────────────
    // Sólo al arrancar. Los eventos van del más viejo al más nuevo; se quedan
    // los últimos CAPACITY. A los que les falta un envío les toca RESEND_MS
    // después del arranque.
    void restore(uint32_t nextSeq, const Event* events, uint8_t count, const Event* pending) {
        _count = 0;
        uint8_t first = count > CAPACITY ? count - CAPACITY : 0;
        for (uint8_t i = first; i < count; i++) {
            _events[_count] = events[i];
            _sentAtMs[_count] = 0;
            _count++;
        }
        _pending = pending ? *pending : Event();
        _checkpoint = _pending.elapsed;
        // El contador nunca vuelve atrás, aunque el archivo traiga uno viejo
        uint32_t top = _pending.seq;
        for (uint8_t i = 0; i < _count; i++) {
            if (_events[i].seq > top) top = _events[i].seq;
        }
        _nextSeq = nextSeq > top ? nextSeq : top + 1;
        if (_nextSeq == 0) _nextSeq = 1;
    }

private:
    Event _events[CAPACITY];
    uint32_t _sentAtMs[CAPACITY] = {};
    Event _pending;
    Event _none;
    uint8_t _count = 0;
    uint32_t _nextSeq = 1;
    uint32_t _checkpoint = 0;
    uint32_t _revision = 0;
};

}  // namespace irrigation

#endif
