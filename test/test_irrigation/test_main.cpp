// Núcleo del riego por pulsos y de su registro:  pio test -e native
#include <unity.h>
#include <string>
#include "../../lib/ppc-irrigation/src/core/IrrigationService.h"
#include "../../lib/ppc-irrigation/src/core/JournalJson.h"
#include "../../lib/ppc-timer/src/core/OutputPolicy.h"

using namespace irrigation;

void setUp() {}
void tearDown() {}

struct FakeValve : ValvePort {
    bool isOpenNow = false;
    int opens = 0, closes = 0;
    void open() override { isOpenNow = true; opens++; }
    void close() override { isOpenNow = false; closes++; }
    bool isOpen() const override { return isOpenNow; }
};

// ── Cantidad <-> tiempo ─────────────────────────────────────────────────────

static void test_dosing_4lph() {
    TEST_ASSERT_EQUAL_UINT32(225, Dosing::secondsForMl(250, 4));   // 250 mL = 3 min 45 s
    TEST_ASSERT_EQUAL_UINT32(900, Dosing::secondsForMl(1000, 4));  // 1 L = 15 min
    TEST_ASSERT_EQUAL_UINT32(60, Dosing::secondsForMl(66.7f, 4));
    TEST_ASSERT_FLOAT_WITHIN(0.01f, 250.0f, Dosing::mlForSeconds(225, 4));
    TEST_ASSERT_FLOAT_WITHIN(0.01f, 66.67f, Dosing::mlForSeconds(60, 4));
}

static void test_dosing_other_flows_and_limits() {
    TEST_ASSERT_EQUAL_UINT32(450, Dosing::secondsForMl(250, 2));
    TEST_ASSERT_EQUAL_UINT32(113, Dosing::secondsForMl(250, 8));   // 112,5 redondea arriba
    TEST_ASSERT_EQUAL_UINT32(1, Dosing::secondsForMl(0.1f, 4));    // nunca 0 si se pidió algo
    TEST_ASSERT_EQUAL_UINT32(0, Dosing::secondsForMl(0, 4));
    TEST_ASSERT_EQUAL_UINT32(0, Dosing::secondsForMl(-5, 4));
    TEST_ASSERT_EQUAL_UINT32(0, Dosing::secondsForMl(250, 0));
    TEST_ASSERT_EQUAL_FLOAT(0, Dosing::mlForSeconds(60, 0));
}

// ── Pulso ───────────────────────────────────────────────────────────────────

static void test_pulse_runs_and_closes() {
    FakeValve v; IrrigationService s(v);
    TEST_ASSERT_EQUAL((int)StartError::None, (int)s.start(10, 1000, 1796565731));
    TEST_ASSERT_TRUE(v.isOpen());
    TEST_ASSERT_TRUE(s.active());
    TEST_ASSERT_EQUAL_UINT32(10, s.total());
    s.tick(1000 + 4500);
    TEST_ASSERT_TRUE(v.isOpen());
    TEST_ASSERT_EQUAL_UINT32(4, s.elapsed(5500));
    TEST_ASSERT_EQUAL_UINT32(6, s.remaining(5500));
    s.tick(1000 + 9999);
    TEST_ASSERT_TRUE(v.isOpen());          // todavía no
    s.tick(1000 + 10000);
    TEST_ASSERT_FALSE(v.isOpen());
    TEST_ASSERT_FALSE(s.active());
    TEST_ASSERT_EQUAL_UINT32(0, s.total());
    TEST_ASSERT_EQUAL_UINT32(0, s.remaining(20000));
    TEST_ASSERT_EQUAL((int)Result::Ok, (int)s.last().result);
    TEST_ASSERT_EQUAL_UINT32(10, s.last().planned);
    TEST_ASSERT_EQUAL_UINT32(10, s.last().elapsed);
    TEST_ASSERT_EQUAL_UINT32(1796565731, s.last().at);
    TEST_ASSERT_EQUAL(1, v.opens);
    TEST_ASSERT_EQUAL(1, v.closes);
}

static void test_pulse_by_amount_uses_the_flow() {
    FakeValve v; IrrigationService s(v);
    TEST_ASSERT_EQUAL((int)StartError::None, (int)s.startMl(250, 0, 0));
    TEST_ASSERT_EQUAL_UINT32(225, s.total());
    s.stop(1000);
    TEST_ASSERT_TRUE(s.setFlow(2));
    TEST_ASSERT_EQUAL((int)StartError::None, (int)s.startMl(250, 5000, 0));
    TEST_ASSERT_EQUAL_UINT32(450, s.total());
}

static void test_stop_cuts_and_records() {
    FakeValve v; IrrigationService s(v);
    s.start(60, 0, 0);
    TEST_ASSERT_TRUE(s.stop(21400));
    TEST_ASSERT_FALSE(v.isOpen());
    TEST_ASSERT_FALSE(s.active());
    TEST_ASSERT_EQUAL((int)Result::Stopped, (int)s.last().result);
    TEST_ASSERT_EQUAL_UINT32(60, s.last().planned);
    TEST_ASSERT_EQUAL_UINT32(21, s.last().elapsed);
    TEST_ASSERT_FALSE(s.stop(30000));      // ya no hay nada que cortar
}

static void test_limits() {
    FakeValve v; IrrigationService s(v);
    TEST_ASSERT_EQUAL((int)StartError::BadDuration, (int)s.start(0, 0, 0));
    TEST_ASSERT_EQUAL((int)StartError::BadDuration, (int)s.start(3601, 0, 0));
    TEST_ASSERT_EQUAL((int)StartError::BadDuration, (int)s.startMl(0, 0, 0));
    TEST_ASSERT_EQUAL((int)StartError::BadDuration, (int)s.startMl(4001, 0, 0));  // 4 L/h: más de 60 min
    TEST_ASSERT_FALSE(v.isOpen());
    TEST_ASSERT_EQUAL(0, v.opens);
    TEST_ASSERT_EQUAL((int)StartError::None, (int)s.start(3600, 0, 0));
}

static void test_one_pulse_at_a_time() {
    FakeValve v; IrrigationService s(v);
    s.start(30, 0, 0);
    TEST_ASSERT_EQUAL((int)StartError::Busy, (int)s.start(10, 5000, 0));
    TEST_ASSERT_EQUAL_UINT32(30, s.total());   // el primero sigue igual
    s.tick(30000);
    TEST_ASSERT_EQUAL((int)StartError::None, (int)s.start(10, 31000, 0));
}

// Salida encendida a mano: no se toma como pulso (quedaría guardada encendida)
static void test_refuses_when_output_is_on() {
    FakeValve v; IrrigationService s(v);
    v.isOpenNow = true;
    TEST_ASSERT_EQUAL((int)StartError::OutputOn, (int)s.start(10, 0, 0));
    TEST_ASSERT_FALSE(s.active());
    TEST_ASSERT_TRUE(v.isOpen());              // no la toca
    TEST_ASSERT_EQUAL(0, v.closes);
}

// Apagaron la salida por otro lado en medio del pulso
static void test_interrupted_from_outside() {
    FakeValve v; IrrigationService s(v);
    s.start(60, 0, 0);
    s.tick(10000);
    v.isOpenNow = false;                       // interruptor de "Salidas", un horario...
    s.tick(12300);
    TEST_ASSERT_FALSE(s.active());
    TEST_ASSERT_EQUAL((int)Result::Interrupted, (int)s.last().result);
    TEST_ASSERT_EQUAL_UINT32(12, s.last().elapsed);
    TEST_ASSERT_EQUAL(0, v.closes);            // no vuelve a cerrar lo que ya está cerrado
}

// El programa principal se trabó: cierra el guardián y tick() lo anota después
static void test_guard_closes_when_main_loop_is_late() {
    FakeValve v; IrrigationService s(v);
    s.start(10, 0, 0);
    s.tick(9000);
    s.guardExpired();                          // a los 12 s, desde otro contexto
    TEST_ASSERT_FALSE(v.isOpen());
    TEST_ASSERT_TRUE(s.active());              // todavía sin anotar
    s.tick(25000);                             // el programa vuelve
    TEST_ASSERT_FALSE(s.active());
    TEST_ASSERT_EQUAL((int)Result::Guard, (int)s.last().result);
    TEST_ASSERT_EQUAL_UINT32(10, s.last().elapsed);
}

// Si el programa cerró a tiempo, el guardián no hace nada
static void test_guard_is_idle_after_a_normal_end() {
    FakeValve v; IrrigationService s(v);
    s.start(10, 0, 0);
    s.tick(10000);
    s.guardExpired();
    TEST_ASSERT_EQUAL(1, v.closes);
    TEST_ASSERT_EQUAL((int)Result::Ok, (int)s.last().result);
    // Ni toca una salida que después se encendió a mano
    v.isOpenNow = true;
    s.guardExpired();
    TEST_ASSERT_TRUE(v.isOpen());
}

// ── Registro de riegos ──────────────────────────────────────────────────────

// Cada pulso deja un evento con todo lo que hace falta para el historial
static void test_journal_records_each_pulse() {
    FakeValve v; IrrigationService s(v);
    s.setFlow(4); s.setDrippers(6);
    TEST_ASSERT_EQUAL_UINT8(0, s.journal().count());
    TEST_ASSERT_EQUAL_UINT32(0, s.last().seq);                    // todavía ninguno
    TEST_ASSERT_EQUAL((int)Result::None, (int)s.last().result);

    s.startMl(250, 1000, 1796565731);
    TEST_ASSERT_TRUE(s.journal().hasPending());                   // anotado al abrir
    TEST_ASSERT_EQUAL_UINT32(1, s.journal().pending().seq);
    TEST_ASSERT_EQUAL_UINT8(0, s.journal().count());
    s.tick(1000 + 225000);
    TEST_ASSERT_FALSE(s.journal().hasPending());
    TEST_ASSERT_EQUAL_UINT8(1, s.journal().count());
    const Event& e = s.last();
    TEST_ASSERT_EQUAL_UINT32(1, e.seq);
    TEST_ASSERT_EQUAL_UINT32(1796565731, e.at);
    TEST_ASSERT_EQUAL((int)Mode::Pulse, (int)e.mode);
    TEST_ASSERT_EQUAL((int)Source::Manual, (int)e.source);
    TEST_ASSERT_EQUAL_UINT32(225, e.planned);
    TEST_ASSERT_EQUAL_UINT32(225, e.elapsed);
    TEST_ASSERT_EQUAL_FLOAT(4.0f, e.lph);
    TEST_ASSERT_EQUAL_UINT16(6, e.drippers);
    TEST_ASSERT_EQUAL((int)Result::Ok, (int)e.result);
    TEST_ASSERT_FLOAT_WITHIN(0.01f, 250.0f, e.ml());
    TEST_ASSERT_EQUAL_UINT8(0, e.sent);

    // Los ajustes que valen son los del momento del riego
    s.setFlow(2); s.setDrippers(1);
    TEST_ASSERT_EQUAL_FLOAT(4.0f, s.last().lph);
}

static void test_journal_event_for_each_result() {
    FakeValve v; IrrigationService s(v);
    s.start(60, 0, 100);
    s.stop(21400);                                                // cortado
    TEST_ASSERT_EQUAL((int)Result::Stopped, (int)s.last().result);
    TEST_ASSERT_EQUAL_UINT32(21, s.last().elapsed);
    TEST_ASSERT_FLOAT_WITHIN(0.01f, 23.33f, s.last().ml());       // lo que regó, no lo pedido

    s.start(60, 30000, 200);
    v.isOpenNow = false;                                          // apagaron la salida
    s.tick(42300);
    TEST_ASSERT_EQUAL((int)Result::Interrupted, (int)s.last().result);
    TEST_ASSERT_EQUAL_UINT32(12, s.last().elapsed);

    s.start(10, 50000, 300);
    s.guardExpired();
    s.tick(70000);
    TEST_ASSERT_EQUAL((int)Result::Guard, (int)s.last().result);
    TEST_ASSERT_EQUAL_UINT32(10, s.last().elapsed);

    TEST_ASSERT_EQUAL_UINT8(3, s.journal().count());
    TEST_ASSERT_EQUAL_UINT32(1, s.journal().at(0).seq);           // numerados en orden
    TEST_ASSERT_EQUAL_UINT32(2, s.journal().at(1).seq);
    TEST_ASSERT_EQUAL_UINT32(3, s.journal().at(2).seq);
    TEST_ASSERT_EQUAL_UINT32(100, s.journal().at(0).at);
    TEST_ASSERT_EQUAL_UINT32(300, s.journal().at(2).at);
}

static void test_journal_keeps_the_source() {
    FakeValve v; IrrigationService s(v);
    s.start(5, 0, 0, Source::Schedule);
    TEST_ASSERT_EQUAL((int)Source::Schedule, (int)s.journal().pending().source);
    s.tick(5000);
    TEST_ASSERT_EQUAL((int)Source::Schedule, (int)s.last().source);
    s.startMl(10, 6000, 0);                                       // sin decir nada: manual
    s.tick(60000);
    TEST_ASSERT_EQUAL((int)Source::Manual, (int)s.last().source);
    TEST_ASSERT_EQUAL_STRING("schedule", sourceName(Source::Schedule));
    TEST_ASSERT_EQUAL_STRING("manual", sourceName(Source::Manual));
    TEST_ASSERT_EQUAL_STRING("pulse", modeName(Mode::Pulse));
    TEST_ASSERT_EQUAL_STRING("direct", modeName(Mode::Direct));
}

// Un pedido rechazado no deja nada en el registro
static void test_rejected_requests_leave_no_event() {
    FakeValve v; IrrigationService s(v);
    uint32_t r = s.journal().revision();
    s.start(0, 0, 0);
    s.start(3601, 0, 0);
    s.startMl(0, 0, 0);
    TEST_ASSERT_EQUAL_UINT8(0, s.journal().count());
    TEST_ASSERT_FALSE(s.journal().hasPending());
    TEST_ASSERT_EQUAL_UINT32(r, s.journal().revision());
    s.start(30, 0, 0);
    TEST_ASSERT_EQUAL((int)StartError::Busy, (int)s.start(10, 1000, 0));
    TEST_ASSERT_EQUAL_UINT32(1, s.journal().pending().seq);       // sigue el mismo
    TEST_ASSERT_EQUAL_UINT32(30, s.journal().pending().planned);
}

// La salida encendida por fuera (interruptor, horario): apertura directa
static void test_direct_opening_is_recorded() {
    FakeValve v; IrrigationService s(v);
    s.setDrippers(6);
    s.tick(1000, 500);
    TEST_ASSERT_FALSE(s.directOpen());
    v.isOpenNow = true;                                           // la encendieron a mano
    s.tick(2000, 1796565731);
    TEST_ASSERT_TRUE(s.directOpen());
    TEST_ASSERT_FALSE(s.active());                                // no es un pulso
    TEST_ASSERT_TRUE(s.journal().hasPending());
    TEST_ASSERT_EQUAL((int)Mode::Direct, (int)s.journal().pending().mode);
    TEST_ASSERT_EQUAL((int)Source::Manual, (int)s.journal().pending().source);
    TEST_ASSERT_EQUAL_UINT32(1796565731, s.journal().pending().at);
    TEST_ASSERT_EQUAL_UINT32(0, s.journal().pending().planned);
    // No se puede regar por pulso encima
    TEST_ASSERT_EQUAL((int)StartError::OutputOn, (int)s.start(10, 3000, 0));
    TEST_ASSERT_EQUAL_UINT32(1, s.journal().pending().seq);

    s.tick(2000 + 600000, 0);                                     // sigue abierta
    TEST_ASSERT_EQUAL_UINT32(600, s.journal().pending().elapsed);
    v.isOpenNow = false;                                          // la apagaron
    s.tick(2000 + 900500, 0);
    TEST_ASSERT_FALSE(s.directOpen());
    TEST_ASSERT_EQUAL_UINT8(1, s.journal().count());
    TEST_ASSERT_EQUAL((int)Mode::Direct, (int)s.last().mode);
    TEST_ASSERT_EQUAL((int)Result::Ok, (int)s.last().result);
    TEST_ASSERT_EQUAL_UINT32(900, s.last().elapsed);
    TEST_ASSERT_FLOAT_WITHIN(0.01f, 1000.0f, s.last().ml());      // 15 min a 4 L/h
    TEST_ASSERT_EQUAL(0, v.opens);                                // el servicio no tocó la válvula
    TEST_ASSERT_EQUAL(0, v.closes);
}

// El origen de una apertura directa lo avisa quien conmutó la salida
static void test_direct_opening_source_hint() {
    FakeValve v; IrrigationService s(v);
    v.isOpenNow = true;
    s.hintSource(Source::Schedule);                               // la encendió un horario
    s.tick(1000, 0);
    TEST_ASSERT_EQUAL((int)Source::Schedule, (int)s.journal().pending().source);
    v.isOpenNow = false;
    s.tick(5000, 0);
    TEST_ASSERT_EQUAL((int)Source::Schedule, (int)s.last().source);

    // El aviso vale sólo para el tick siguiente
    s.hintSource(Source::Schedule);
    s.tick(6000, 0);                                              // no se abrió nada
    v.isOpenNow = true;
    s.tick(7000, 0);
    TEST_ASSERT_EQUAL((int)Source::Manual, (int)s.journal().pending().source);
    v.isOpenNow = false;
    s.tick(8000, 0);

    // Y no cambia el origen de un pulso que arranca después
    s.hintSource(Source::Schedule);
    s.start(5, 9000, 0);
    TEST_ASSERT_EQUAL((int)Source::Manual, (int)s.journal().pending().source);
}

// Apagaron la salida y enseguida piden un pulso, sin tick() en el medio:
// la apertura directa se cierra antes de anotar el pulso
static void test_pulse_right_after_a_direct_opening() {
    FakeValve v; IrrigationService s(v);
    v.isOpenNow = true;
    s.tick(0, 0);
    v.isOpenNow = false;
    TEST_ASSERT_EQUAL((int)StartError::None, (int)s.start(10, 30000, 0));
    TEST_ASSERT_FALSE(s.directOpen());
    TEST_ASSERT_EQUAL_UINT8(1, s.journal().count());
    TEST_ASSERT_EQUAL((int)Mode::Direct, (int)s.journal().at(0).mode);
    TEST_ASSERT_EQUAL_UINT32(30, s.journal().at(0).elapsed);
    TEST_ASSERT_EQUAL((int)Mode::Pulse, (int)s.journal().pending().mode);
    TEST_ASSERT_EQUAL_UINT32(2, s.journal().pending().seq);
}

// La placa se reinició (o se cortó la luz) con la válvula abierta
static void test_restart_closes_the_pending_event() {
    FakeValve v; IrrigationService s(v);
    s.start(225, 0, 1796565731, Source::Schedule);
    uint32_t r = s.journal().revision();
    s.tick(60000);
    TEST_ASSERT_TRUE(s.journal().revision() > r);                 // guardó a los 60 s...
    r = s.journal().revision();
    s.tick(119000);
    TEST_ASSERT_EQUAL_UINT32(r, s.journal().revision());
    s.tick(120000);
    TEST_ASSERT_TRUE(s.journal().revision() > r);                 // ...y a los 120
    JsonDocument doc;
    journalToJson(doc, s.journal());                              // lo que quedó en la placa
    s.tick(131000);                                               // siguió regando hasta los 131

    // Reinicio con la marca de la memoria que sobrevive: sabe el segundo exacto
    FakeValve v2; IrrigationService afterReset(v2);
    TEST_ASSERT_TRUE(journalFromJson(doc, afterReset.journal()));
    RestartMark mark; mark.seq = 1; mark.elapsed = 131;
    TEST_ASSERT_TRUE(afterReset.recoverRestart(mark));
    TEST_ASSERT_FALSE(afterReset.active());
    TEST_ASSERT_FALSE(afterReset.journal().hasPending());
    TEST_ASSERT_EQUAL((int)Result::Restart, (int)afterReset.last().result);
    TEST_ASSERT_EQUAL_UINT32(225, afterReset.last().planned);
    TEST_ASSERT_EQUAL_UINT32(131, afterReset.last().elapsed);
    TEST_ASSERT_EQUAL_UINT32(1796565731, afterReset.last().at);
    TEST_ASSERT_EQUAL((int)Source::Schedule, (int)afterReset.last().source);
    TEST_ASSERT_EQUAL_UINT8(0, afterReset.last().sent);           // falta mandarlo
    TEST_ASSERT_FALSE(afterReset.recoverRestart(mark));           // una sola vez

    // Corte de luz: sin marca, queda lo último que se guardó
    FakeValve v3; IrrigationService afterPowerCut(v3);
    journalFromJson(doc, afterPowerCut.journal());
    TEST_ASSERT_TRUE(afterPowerCut.recoverRestart(RestartMark()));
    TEST_ASSERT_EQUAL_UINT32(120, afterPowerCut.last().elapsed);

    // Una marca de otro riego no cuenta, y nunca más de lo pedido
    FakeValve v4; IrrigationService other(v4);
    journalFromJson(doc, other.journal());
    RestartMark stale; stale.seq = 7; stale.elapsed = 999;
    other.recoverRestart(stale);
    TEST_ASSERT_EQUAL_UINT32(120, other.last().elapsed);
    FakeValve v5; IrrigationService capped(v5);
    journalFromJson(doc, capped.journal());
    RestartMark late; late.seq = 1; late.elapsed = 999;
    capped.recoverRestart(late);
    TEST_ASSERT_EQUAL_UINT32(225, capped.last().elapsed);

    // El que sigue no repite el número
    TEST_ASSERT_EQUAL((int)StartError::None, (int)afterReset.start(5, 0, 0));
    TEST_ASSERT_EQUAL_UINT32(2, afterReset.journal().pending().seq);

    // Sin nada pendiente no hay nada que cerrar
    FakeValve v6; IrrigationService clean(v6);
    TEST_ASSERT_FALSE(clean.recoverRestart(mark));
    TEST_ASSERT_EQUAL_UINT8(0, clean.journal().count());
}

// Guarda los últimos CAPACITY: el más viejo se pierde
static void test_journal_capacity() {
    FakeValve v; IrrigationService s(v);
    for (uint32_t i = 0; i < 15; i++) {
        s.start(1, i * 10000, 1000 + i);
        s.tick(i * 10000 + 1000);
    }
    TEST_ASSERT_EQUAL_UINT8(Journal::CAPACITY, s.journal().count());
    TEST_ASSERT_EQUAL_UINT32(4, s.journal().at(0).seq);           // 15 - 12 + 1
    TEST_ASSERT_EQUAL_UINT32(15, s.last().seq);
    TEST_ASSERT_EQUAL_UINT32(16, s.journal().nextSeq());
    TEST_ASSERT_EQUAL_UINT32(0, s.journal().at(200).seq);         // fuera de rango: vacío
}

// Cada evento sale dos veces: al cerrar y cinco minutos después
static void test_journal_sends_each_event_twice() {
    Journal j;
    TEST_ASSERT_NULL(j.nextToSend(0));
    j.open(Mode::Pulse, Source::Manual, 10, 0, 4, 1);
    TEST_ASSERT_NULL(j.nextToSend(1000));                         // abierto: todavía no
    j.close(Result::Ok, 10);
    j.open(Mode::Pulse, Source::Manual, 20, 0, 4, 1);
    j.close(Result::Ok, 20);

    const Event* e = j.nextToSend(50000);
    TEST_ASSERT_NOT_NULL(e);
    TEST_ASSERT_EQUAL_UINT32(1, e->seq);                          // primero el más viejo
    uint32_t r = j.revision();
    j.markSent(1, 50000);
    TEST_ASSERT_TRUE(j.revision() > r);                           // hay que guardarlo
    e = j.nextToSend(51000);
    TEST_ASSERT_EQUAL_UINT32(2, e->seq);
    j.markSent(2, 51000);
    TEST_ASSERT_NULL(j.nextToSend(52000));                        // nada hasta el reenvío
    TEST_ASSERT_NULL(j.nextToSend(50000 + Journal::RESEND_MS - 1));
    e = j.nextToSend(50000 + Journal::RESEND_MS);
    TEST_ASSERT_EQUAL_UINT32(1, e->seq);
    j.markSent(1, 50000 + Journal::RESEND_MS);
    e = j.nextToSend(51000 + Journal::RESEND_MS);
    TEST_ASSERT_EQUAL_UINT32(2, e->seq);
    j.markSent(2, 51000 + Journal::RESEND_MS);
    TEST_ASSERT_NULL(j.nextToSend(0xFFFFFFF0UL));                 // listo: nunca más
    TEST_ASSERT_EQUAL_UINT8(Journal::SENDS, j.at(0).sent);
    j.markSent(99, 0);                                            // uno que no existe: nada
}

// Mientras está abierta se guarda cada tanto cuánto lleva
static void test_journal_checkpoints_while_open() {
    Journal j;
    j.open(Mode::Direct, Source::Manual, 0, 0, 4, 1);
    uint32_t r = j.revision();
    j.progress(30);
    TEST_ASSERT_EQUAL_UINT32(r, j.revision());                    // todavía no vale la pena
    TEST_ASSERT_EQUAL_UINT32(30, j.pending().elapsed);
    j.progress(60);
    TEST_ASSERT_TRUE(j.revision() > r);
    r = j.revision();
    j.progress(61);
    j.progress(119);
    TEST_ASSERT_EQUAL_UINT32(r, j.revision());
    j.progress(120);
    TEST_ASSERT_TRUE(j.revision() > r);
    Journal idle;
    idle.progress(500);                                           // sin nada abierto no hace nada
    TEST_ASSERT_EQUAL_UINT32(0, idle.revision());
    TEST_ASSERT_FALSE(idle.close(Result::Ok, 5));
}

// ── El registro como JSON ───────────────────────────────────────────────────

static void test_event_json_for_the_cloud() {
    FakeValve v; IrrigationService s(v);
    s.setDrippers(6);
    s.startMl(250, 0, 1796565731);
    s.tick(225000);
    JsonDocument doc;
    fillEvent(doc["irrigationEvent"].to<JsonObject>(), s.last());
    std::string out;
    serializeJson(doc, out);
    TEST_ASSERT_EQUAL_STRING(
        "{\"irrigationEvent\":{\"seq\":1,\"at\":1796565731,\"mode\":\"pulse\",\"source\":\"manual\","
        "\"planned\":225,\"elapsed\":225,\"ml\":250,\"lph\":4,\"drippers\":6,\"result\":\"ok\"}}",
        out.c_str());

    // Sin hora, sin "at"; la cantidad con un decimal
    s.start(60, 300000, 0, Source::Schedule);
    s.stop(300000 + 30500);
    doc.clear();
    fillEvent(doc.to<JsonObject>(), s.last());
    TEST_ASSERT_TRUE(doc["at"].isNull());
    TEST_ASSERT_EQUAL_STRING("schedule", doc["source"].as<const char*>());
    TEST_ASSERT_EQUAL_STRING("stopped", doc["result"].as<const char*>());
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 33.3f, doc["ml"].as<float>());
}

static void test_journal_file_round_trip() {
    FakeValve v; IrrigationService s(v);
    s.setFlow(2.5f); s.setDrippers(8);
    s.start(10, 0, 111);
    s.tick(10000);
    s.journal().markSent(1, 10000);
    v.isOpenNow = true;                                           // apertura directa por horario
    s.hintSource(Source::Schedule);
    s.tick(20000, 222);
    v.isOpenNow = false;
    s.tick(80000, 0);
    s.start(100, 90000, 333);                                     // queda abierto
    s.tick(90000 + 60000);

    JsonDocument doc;
    journalToJson(doc, s.journal());
    std::string file;
    serializeJson(doc, file);
    TEST_ASSERT_TRUE(file.size() < 400);                          // compacto

    JsonDocument parsed;
    TEST_ASSERT_TRUE(deserializeJson(parsed, file) == DeserializationError::Ok);
    Journal j;
    TEST_ASSERT_TRUE(journalFromJson(parsed, j));
    TEST_ASSERT_EQUAL_UINT8(2, j.count());
    TEST_ASSERT_EQUAL_UINT32(1, j.at(0).seq);
    TEST_ASSERT_EQUAL_UINT32(111, j.at(0).at);
    TEST_ASSERT_EQUAL_UINT32(10, j.at(0).elapsed);
    TEST_ASSERT_EQUAL_FLOAT(2.5f, j.at(0).lph);
    TEST_ASSERT_EQUAL_UINT16(8, j.at(0).drippers);
    TEST_ASSERT_EQUAL_UINT8(1, j.at(0).sent);
    TEST_ASSERT_EQUAL((int)Mode::Direct, (int)j.at(1).mode);
    TEST_ASSERT_EQUAL((int)Source::Schedule, (int)j.at(1).source);
    TEST_ASSERT_EQUAL((int)Result::Ok, (int)j.at(1).result);
    TEST_ASSERT_EQUAL_UINT32(60, j.at(1).elapsed);
    TEST_ASSERT_EQUAL_UINT8(0, j.at(1).sent);
    TEST_ASSERT_TRUE(j.hasPending());
    TEST_ASSERT_EQUAL_UINT32(3, j.pending().seq);
    TEST_ASSERT_EQUAL_UINT32(100, j.pending().planned);
    TEST_ASSERT_EQUAL_UINT32(60, j.pending().elapsed);            // lo del último guardado
    TEST_ASSERT_EQUAL_UINT32(4, j.nextSeq());
    // Después de un arranque: lo que nunca salió, enseguida; lo que salió una
    // vez, cinco minutos después
    TEST_ASSERT_EQUAL_UINT32(2, j.nextToSend(1000)->seq);
    j.markSent(2, 1000);
    TEST_ASSERT_NULL(j.nextToSend(2000));
    TEST_ASSERT_EQUAL_UINT32(1, j.nextToSend(Journal::RESEND_MS)->seq);
}

static void test_journal_file_that_is_no_good() {
    Journal j;
    j.open(Mode::Pulse, Source::Manual, 5, 0, 4, 1);
    j.close(Result::Ok, 5);
    JsonDocument doc;
    TEST_ASSERT_FALSE(journalFromJson(doc, j));                   // vacío
    deserializeJson(doc, "{\"v\":2,\"next\":9,\"events\":[]}");
    TEST_ASSERT_FALSE(journalFromJson(doc, j));                   // otra versión
    deserializeJson(doc, "{\"v\":1,\"next\":9}");
    TEST_ASSERT_FALSE(journalFromJson(doc, j));                   // sin eventos
    TEST_ASSERT_EQUAL_UINT8(1, j.count());                        // el registro no se tocó
    TEST_ASSERT_EQUAL_UINT32(2, j.nextSeq());

    // Los eventos que no se entienden se saltean; el contador no vuelve atrás
    deserializeJson(doc, "{\"v\":1,\"next\":2,\"events\":["
                         "[5,100,0,0,10,10,4,1,1,2],"             // bien
                         "[6,100,0,0,10,10,4,1],"                 // corto
                         "[0,100,0,0,10,10,4,1,1,0],"             // sin número
                         "[7,100,9,0,10,10,4,1,1,0],"             // modo que no existe
                         "[8,100,0,0,10,10,4,1,0,0],"             // cerrado sin resultado
                         "\"x\","
                         "[9,100,1,1,0,30,4,1,5,9]"               // bien (envíos de más: tope)
                         "],\"open\":[3,1,0]}");
    TEST_ASSERT_TRUE(journalFromJson(doc, j));
    TEST_ASSERT_EQUAL_UINT8(2, j.count());
    TEST_ASSERT_EQUAL_UINT32(5, j.at(0).seq);
    TEST_ASSERT_EQUAL_UINT32(9, j.at(1).seq);
    TEST_ASSERT_EQUAL_UINT8(Journal::SENDS, j.at(1).sent);
    TEST_ASSERT_FALSE(j.hasPending());
    TEST_ASSERT_EQUAL_UINT32(10, j.nextSeq());
}

// ── Salidas que no se guardan encendidas (la electroválvula) ────────────────

static void test_volatile_outputs_are_never_saved_on() {
    const uint32_t mask = 1u << 0;                                // canal 1: la válvula
    TEST_ASSERT_TRUE(output_policy::isVolatile(mask, 0));
    TEST_ASSERT_FALSE(output_policy::isVolatile(mask, 1));
    TEST_ASSERT_FALSE(output_policy::isVolatile(mask, -1));
    TEST_ASSERT_FALSE(output_policy::isVolatile(mask, 32));
    TEST_ASSERT_FALSE(output_policy::isVolatile(0, 0));                 // sin máscara, como siempre
    // Aunque esté encendida (regando) se guarda apagada
    TEST_ASSERT_FALSE(output_policy::stateToSave(mask, 0, true));
    TEST_ASSERT_TRUE(output_policy::stateToSave(mask, 1, true));
    TEST_ASSERT_FALSE(output_policy::stateToSave(mask, 1, false));
    TEST_ASSERT_TRUE(output_policy::stateToSave(0, 0, true));
    // Y aunque un archivo viejo la traiga encendida, no se vuelve a encender
    TEST_ASSERT_FALSE(output_policy::shouldRestore(mask, 0, true));
    TEST_ASSERT_TRUE(output_policy::shouldRestore(mask, 3, true));
    TEST_ASSERT_FALSE(output_policy::shouldRestore(mask, 3, false));
    // Conmutarla no reescribe el archivo
    TEST_ASSERT_FALSE(output_policy::changeIsSaved(mask, 0));
    TEST_ASSERT_TRUE(output_policy::changeIsSaved(mask, 2));
}

static void test_config_limits_and_revision() {
    FakeValve v; IrrigationService s(v);
    TEST_ASSERT_EQUAL_FLOAT(4.0f, s.config().lph);
    TEST_ASSERT_EQUAL_UINT16(1, s.config().drippers);
    uint32_t r = s.revision();
    TEST_ASSERT_FALSE(s.setFlow(0));
    TEST_ASSERT_FALSE(s.setFlow(0.05f));
    TEST_ASSERT_FALSE(s.setFlow(101));
    TEST_ASSERT_FALSE(s.setDrippers(0));
    TEST_ASSERT_FALSE(s.setDrippers(1001));
    TEST_ASSERT_EQUAL_UINT32(r, s.revision());
    TEST_ASSERT_TRUE(s.setFlow(2.5f));
    TEST_ASSERT_TRUE(s.setDrippers(6));
    TEST_ASSERT_EQUAL_FLOAT(2.5f, s.config().lph);
    TEST_ASSERT_EQUAL_UINT16(6, s.config().drippers);
    TEST_ASSERT_TRUE(s.revision() > r);
    r = s.revision();
    TEST_ASSERT_TRUE(s.setFlow(2.5f));         // sin cambio no hay nada que avisar
    TEST_ASSERT_EQUAL_UINT32(r, s.revision());
    s.start(5, 0, 0);
    TEST_ASSERT_TRUE(s.revision() > r);
    r = s.revision();
    s.tick(5000);
    TEST_ASSERT_TRUE(s.revision() > r);
}

// millis() da la vuelta a los 49 días: el pulso no se corta ni se alarga
static void test_survives_millis_wrap() {
    FakeValve v; IrrigationService s(v);
    uint32_t start = 0xFFFFFFFFUL - 3000;      // 3 s antes de la vuelta
    s.start(10, start, 0);
    s.tick(start + 5000);                      // ya dio la vuelta
    TEST_ASSERT_TRUE(s.active());
    TEST_ASSERT_EQUAL_UINT32(5, s.elapsed(start + 5000));
    s.tick(start + 10000);
    TEST_ASSERT_FALSE(s.active());
    TEST_ASSERT_EQUAL((int)Result::Ok, (int)s.last().result);
}

int main() {
    UNITY_BEGIN();
    RUN_TEST(test_dosing_4lph);
    RUN_TEST(test_dosing_other_flows_and_limits);
    RUN_TEST(test_pulse_runs_and_closes);
    RUN_TEST(test_pulse_by_amount_uses_the_flow);
    RUN_TEST(test_stop_cuts_and_records);
    RUN_TEST(test_limits);
    RUN_TEST(test_one_pulse_at_a_time);
    RUN_TEST(test_refuses_when_output_is_on);
    RUN_TEST(test_interrupted_from_outside);
    RUN_TEST(test_guard_closes_when_main_loop_is_late);
    RUN_TEST(test_guard_is_idle_after_a_normal_end);
    RUN_TEST(test_journal_records_each_pulse);
    RUN_TEST(test_journal_event_for_each_result);
    RUN_TEST(test_journal_keeps_the_source);
    RUN_TEST(test_rejected_requests_leave_no_event);
    RUN_TEST(test_direct_opening_is_recorded);
    RUN_TEST(test_direct_opening_source_hint);
    RUN_TEST(test_pulse_right_after_a_direct_opening);
    RUN_TEST(test_restart_closes_the_pending_event);
    RUN_TEST(test_journal_capacity);
    RUN_TEST(test_journal_sends_each_event_twice);
    RUN_TEST(test_journal_checkpoints_while_open);
    RUN_TEST(test_event_json_for_the_cloud);
    RUN_TEST(test_journal_file_round_trip);
    RUN_TEST(test_journal_file_that_is_no_good);
    RUN_TEST(test_volatile_outputs_are_never_saved_on);
    RUN_TEST(test_config_limits_and_revision);
    RUN_TEST(test_survives_millis_wrap);
    return UNITY_END();
}
