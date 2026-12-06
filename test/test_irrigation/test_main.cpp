// Núcleo del riego por pulsos:  pio test -e native
#include <unity.h>
#include "../../lib/ppc-irrigation/src/core/IrrigationService.h"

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

static void test_restart_is_recorded() {
    FakeValve v; IrrigationService s(v);
    s.recordRestart(225, 40, 1796565731);
    TEST_ASSERT_FALSE(s.active());
    TEST_ASSERT_EQUAL((int)Result::Restart, (int)s.last().result);
    TEST_ASSERT_EQUAL_UINT32(225, s.last().planned);
    TEST_ASSERT_EQUAL_UINT32(40, s.last().elapsed);
    s.recordRestart(10, 99, 0);                // nunca más de lo pedido
    TEST_ASSERT_EQUAL_UINT32(10, s.last().elapsed);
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
    RUN_TEST(test_restart_is_recorded);
    RUN_TEST(test_config_limits_and_revision);
    RUN_TEST(test_survives_millis_wrap);
    return UNITY_END();
}
