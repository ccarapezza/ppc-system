#ifndef IRRIGATION_JOURNAL_JSON_H
#define IRRIGATION_JOURNAL_JSON_H

// El registro de riegos como JSON. Dos formas:
// - el evento que sale hacia la nube y la página de la placa, con nombres
//   completos (docs/riego/spec-1.5.md);
// - el archivo de la placa, compacto: cada evento es una lista de números.
// Sólo usa ArduinoJson: se prueba en la PC (pio test -e native).
#include <ArduinoJson.h>
#include <math.h>
#include "IrrigationJournal.h"

namespace irrigation {

inline void fillEvent(JsonObject out, const Event& e) {
    out["seq"] = e.seq;
    if (e.at) out["at"] = e.at;
    out["mode"] = modeName(e.mode);
    out["source"] = sourceName(e.source);
    out["planned"] = e.planned;
    out["elapsed"] = e.elapsed;
    out["ml"] = roundf(e.ml() * 10.0f) / 10.0f;
    out["lph"] = e.lph;
    out["drippers"] = e.drippers;
    out["result"] = resultName(e.result);
}

// ── Archivo ─────────────────────────────────────────────────────────────────
// {"v":1,"next":13,"open":[...],"events":[[...],[...]]}
// Evento: [seq, at, mode, source, planned, elapsed, lph, drippers, result, sent]

static const int JOURNAL_FILE_VERSION = 1;

inline void eventToArray(JsonArray out, const Event& e) {
    out.add(e.seq);
    out.add(e.at);
    out.add((uint8_t)e.mode);
    out.add((uint8_t)e.source);
    out.add(e.planned);
    out.add(e.elapsed);
    out.add(e.lph);
    out.add(e.drippers);
    out.add((uint8_t)e.result);
    out.add(e.sent);
}

// false si la lista no es un evento válido
inline bool eventFromArray(JsonArrayConst in, Event& e) {
    if (in.size() != 10) return false;
    for (JsonVariantConst v : in) {
        if (!v.is<float>()) return false;
    }
    uint32_t mode = in[2], source = in[3], result = in[8], drippers = in[7], sent = in[9];
    e.seq = in[0];
    e.at = in[1];
    e.planned = in[4];
    e.elapsed = in[5];
    e.lph = in[6];
    if (e.seq == 0 || mode > (uint32_t)Mode::Direct || source > (uint32_t)Source::Schedule ||
        result > (uint32_t)Result::Restart || drippers > 0xFFFF || !(e.lph >= 0)) {
        return false;
    }
    e.mode = (Mode)mode;
    e.source = (Source)source;
    e.result = (Result)result;
    e.drippers = (uint16_t)drippers;
    e.sent = sent > Journal::SENDS ? Journal::SENDS : (uint8_t)sent;
    return true;
}

inline void journalToJson(JsonDocument& doc, const Journal& journal) {
    doc["v"] = JOURNAL_FILE_VERSION;
    doc["next"] = journal.nextSeq();
    if (journal.hasPending()) eventToArray(doc["open"].to<JsonArray>(), journal.pending());
    JsonArray events = doc["events"].to<JsonArray>();
    for (uint8_t i = 0; i < journal.count(); i++) eventToArray(events.add<JsonArray>(), journal.at(i));
}

// false si el archivo no sirve (otra versión, roto): el registro no se toca.
// Un evento suelto que no se entiende se saltea.
inline bool journalFromJson(JsonDocument& doc, Journal& journal) {
    if ((doc["v"] | 0) != JOURNAL_FILE_VERSION || !doc["events"].is<JsonArrayConst>()) return false;
    Event events[Journal::CAPACITY];
    uint8_t count = 0;
    JsonArrayConst stored = doc["events"].as<JsonArrayConst>();
    size_t skip = stored.size() > Journal::CAPACITY ? stored.size() - Journal::CAPACITY : 0;
    for (JsonVariantConst v : stored) {
        if (skip) { skip--; continue; }
        Event e;
        // Un evento guardado como cerrado tiene que tener un resultado
        if (eventFromArray(v.as<JsonArrayConst>(), e) && e.result != Result::None) events[count++] = e;
    }
    Event open;
    bool hasOpen = doc["open"].is<JsonArrayConst>() && eventFromArray(doc["open"].as<JsonArrayConst>(), open);
    if (hasOpen) {
        open.result = Result::None;
        open.sent = 0;
    }
    journal.restore(doc["next"] | 1u, events, count, hasOpen ? &open : nullptr);
    return true;
}

}  // namespace irrigation

#endif
