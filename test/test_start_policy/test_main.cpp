// Cómo arranca la radio según el motivo del arranque:  pio test -e native
#include <unity.h>
#include <initializer_list>
#include "../../lib/ppc-base/src/core/StartPolicy.h"

using namespace ppc;

void setUp() {}
void tearDown() {}

// La enchufaron: todo como siempre, con la red propia desde el arranque
static void test_person_starts_everything() {
    StartPlan p = StartPolicy::plan(ResetKind::Person, 0, true);
    TEST_ASSERT_TRUE(p.apAtBoot);
    TEST_ASSERT_FALSE(p.careful);
    TEST_ASSERT_EQUAL_UINT32(0, p.radioDelayMs);
    TEST_ASSERT_EQUAL_UINT32(StartPolicy::AP_BACK_ON_MS, p.apBackOnMs);
}

// Después de una actualización no hay nadie al lado: sin red propia, sin demora
static void test_software_restart_skips_own_network() {
    StartPlan p = StartPolicy::plan(ResetKind::Software, 0, true);
    TEST_ASSERT_FALSE(p.apAtBoot);
    TEST_ASSERT_FALSE(p.careful);
    TEST_ASSERT_EQUAL_UINT32(0, p.radioDelayMs);
    TEST_ASSERT_EQUAL_UINT32(StartPolicy::AP_BACK_ON_MS, p.apBackOnMs);
}

// Sin Wi-Fi cargado la red propia es la única entrada: se prende siempre
static void test_without_wifi_own_network_always() {
    for (ResetKind kind : {ResetKind::Person, ResetKind::Software, ResetKind::Brownout, ResetKind::Fault}) {
        TEST_ASSERT_TRUE(StartPolicy::plan(kind, 3, false).apAtBoot);
    }
}

static void test_unexpected_reset_is_careful() {
    for (ResetKind kind : {ResetKind::Brownout, ResetKind::Fault}) {
        StartPlan p = StartPolicy::plan(kind, 1, true);
        TEST_ASSERT_TRUE(p.careful);
        TEST_ASSERT_FALSE(p.apAtBoot);
        TEST_ASSERT_EQUAL_UINT32(3000, p.radioDelayMs);
        TEST_ASSERT_EQUAL_UINT32(StartPolicy::CAREFUL_AP_BACK_ON_MS, p.apBackOnMs);
    }
}

// Cada reinicio seguido espera un poco más, hasta un tope
static void test_delay_grows_and_stops() {
    TEST_ASSERT_EQUAL_UINT32(3000, StartPolicy::plan(ResetKind::Brownout, 0, true).radioDelayMs);
    TEST_ASSERT_EQUAL_UINT32(12000, StartPolicy::plan(ResetKind::Brownout, 4, true).radioDelayMs);
    TEST_ASSERT_EQUAL_UINT32(30000, StartPolicy::plan(ResetKind::Brownout, 10, true).radioDelayMs);
    TEST_ASSERT_EQUAL_UINT32(30000, StartPolicy::plan(ResetKind::Fault, 255, true).radioDelayMs);
    // Sin Wi-Fi también espera: lo que se demora es la red propia
    TEST_ASSERT_EQUAL_UINT32(6000, StartPolicy::plan(ResetKind::Brownout, 2, false).radioDelayMs);
}

static void test_streak() {
    TEST_ASSERT_EQUAL_UINT8(1, StartPolicy::nextStreak(ResetKind::Brownout, 0));
    TEST_ASSERT_EQUAL_UINT8(5, StartPolicy::nextStreak(ResetKind::Fault, 4));
    TEST_ASSERT_EQUAL_UINT8(255, StartPolicy::nextStreak(ResetKind::Brownout, 255));
    // Un arranque pedido corta la seguidilla
    TEST_ASSERT_EQUAL_UINT8(0, StartPolicy::nextStreak(ResetKind::Person, 9));
    TEST_ASSERT_EQUAL_UINT8(0, StartPolicy::nextStreak(ResetKind::Software, 9));
}

int main() {
    UNITY_BEGIN();
    RUN_TEST(test_person_starts_everything);
    RUN_TEST(test_software_restart_skips_own_network);
    RUN_TEST(test_without_wifi_own_network_always);
    RUN_TEST(test_unexpected_reset_is_careful);
    RUN_TEST(test_delay_grows_and_stops);
    RUN_TEST(test_streak);
    return UNITY_END();
}
