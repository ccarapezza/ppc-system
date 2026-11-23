// Lógica de OTA que no depende de la placa:  pio test -e native
#include <unity.h>
#include <string>
#include "../../lib/ppc-base/src/ota/core/FirmwareId.h"
#include "../../lib/ppc-base/src/ota/core/BootGuard.h"

using namespace ota;

void setUp() {}
void tearDown() {}

static MarkerScanner scan(const std::string& data, size_t chunk) {
    MarkerScanner s;
    for (size_t i = 0; i < data.size(); i += chunk) {
        std::string part = data.substr(i, chunk);
        s.feed(reinterpret_cast<const uint8_t*>(part.data()), part.size());
    }
    return s;
}

static void expectId(const std::string& data, const char* env, const char* version) {
    for (size_t chunk : {1, 2, 3, 5, 7, 16, 1024}) {
        MarkerScanner s = scan(data, chunk);
        TEST_ASSERT_NOT_NULL_MESSAGE(s.identity(), data.c_str());
        TEST_ASSERT_EQUAL_STRING(env, s.identity()->env);
        TEST_ASSERT_EQUAL_STRING(version, s.identity()->version);
    }
}

static void expectNone(const std::string& data) {
    for (size_t chunk : {1, 2, 3, 5, 7, 16, 1024}) {
        TEST_ASSERT_NULL_MESSAGE(scan(data, chunk).identity(), data.c_str());
    }
}

void test_marker_found_in_any_chunking() {
    expectId("PPCFW|ppc-board|1.2.3|", "ppc-board", "1.2.3");
    expectId(std::string("\xE9\x00\x01" "basura", 9) + "PPCFW|ppc-full|10.0.42|" + std::string(500, '\xff'), "ppc-full", "10.0.42");
}

void test_marker_prefix_overlaps() {
    expectId("PPPCFW|ppc-sim|1.0.0|", "ppc-sim", "1.0.0");
    expectId("PPCPPCFW|ppc-sim|1.0.0|", "ppc-sim", "1.0.0");
    expectId("PPCFW|PPCFW|ppc-sim|1.0.0|", "ppc-sim", "1.0.0");
    // El literal del propio buscador queda en el binario, sin env detrás
    expectId(std::string("PPCFW|\0", 7) + "PPCFW|ppc-sim|1.0.0|", "ppc-sim", "1.0.0");
}

void test_marker_rejects_garbage() {
    expectNone("");
    expectNone("PPCFW|");
    expectNone("PPCFW|ppc-sim");
    expectNone("PPCFW|ppc-sim|1.0.0");               // cortada: falta el cierre
    expectNone("PPCFW||1.0.0|");
    expectNone("PPCFW|ppc-sim||");
    expectNone("PPCFW|PPC-SIM|1.0.0|");
    expectNone("PPCFW|ppc_sim|1.0.0|");
    expectNone("PPCFW|ppc-sim|1.0.0-beta|");
    expectNone("PPCFW|" + std::string(24, 'a') + "|1.0.0|");   // no entra en env
    expectNone("PPCFW|ppc-sim|" + std::string(16, '1') + "|");
    expectNone("ppcfw|ppc-sim|1.0.0|");
}

void test_marker_ambiguous() {
    expectNone("PPCFW|ppc-sim|1.0.0|..PPCFW|ppc-board|1.0.0|");
    expectNone("PPCFW|ppc-sim|1.0.0|..PPCFW|ppc-sim|1.0.1|");
    expectId("PPCFW|ppc-sim|1.0.0|..PPCFW|ppc-sim|1.0.0|", "ppc-sim", "1.0.0");
}

void test_version_parsing() {
    uint32_t v[3];
    TEST_ASSERT_TRUE(parseVersion("0.0.0", v));
    TEST_ASSERT_TRUE(parseVersion("1.20.300", v));
    TEST_ASSERT_EQUAL_UINT32(20, v[1]);
    for (const char* bad : {"", "1", "1.2", "1.2.", "1.2.3.", "1.2.3.4", "v1.2.3", "1.2.3-rc1", "01.2.3",
                            "1.2.03", "1..3", " 1.2.3", "1.2.3 ", "-1.2.3", "123456.0.0"}) {
        TEST_ASSERT_FALSE_MESSAGE(parseVersion(bad, v), bad);
    }
}

static Verdict judgeFrom(const char* running, const char* env, const char* version) {
    FirmwareId have{}, want{};
    strcpy(have.env, "ppc-board");
    strcpy(have.version, running);
    strcpy(want.env, env);
    strcpy(want.version, version);
    return judge(have, &want);
}

void test_judge() {
    TEST_ASSERT_EQUAL((int)Verdict::Install, (int)judgeFrom("1.0.0", "ppc-board", "1.0.1"));
    TEST_ASSERT_EQUAL((int)Verdict::Install, (int)judgeFrom("1.9.0", "ppc-board", "1.10.0"));  // no alfabético
    TEST_ASSERT_EQUAL((int)Verdict::Install, (int)judgeFrom("1.9.9", "ppc-board", "2.0.0"));
    TEST_ASSERT_EQUAL((int)Verdict::NotNewer, (int)judgeFrom("1.0.0", "ppc-board", "1.0.0"));
    TEST_ASSERT_EQUAL((int)Verdict::NotNewer, (int)judgeFrom("1.10.0", "ppc-board", "1.9.0"));
    TEST_ASSERT_EQUAL((int)Verdict::NotNewer, (int)judgeFrom("2.0.0", "ppc-board", "1.99.99"));
    TEST_ASSERT_EQUAL((int)Verdict::WrongModel, (int)judgeFrom("1.0.0", "ppc-full", "9.0.0"));
    TEST_ASSERT_EQUAL((int)Verdict::WrongModel, (int)judgeFrom("1.0.0", "ppc-boar", "9.0.0"));
    TEST_ASSERT_EQUAL((int)Verdict::WrongModel, (int)judgeFrom("1.0.0", "ppc-board2", "9.0.0"));
    TEST_ASSERT_EQUAL((int)Verdict::BadVersion, (int)judgeFrom("1.0.0", "ppc-board", "1.1"));
    TEST_ASSERT_EQUAL((int)Verdict::BadVersion, (int)judgeFrom("dev", "ppc-board", "1.1.0"));
    FirmwareId have{};
    TEST_ASSERT_EQUAL((int)Verdict::NoIdentity, (int)judge(have, nullptr));
}

void test_boot_guard_boot() {
    TEST_ASSERT_EQUAL((int)Health::Wait, (int)BootGuard::onBoot(1));
    TEST_ASSERT_EQUAL((int)Health::Wait, (int)BootGuard::onBoot(BootGuard::MAX_BOOTS));
    TEST_ASSERT_EQUAL((int)Health::Rollback, (int)BootGuard::onBoot(BootGuard::MAX_BOOTS + 1));
    TEST_ASSERT_EQUAL((int)Health::Rollback, (int)BootGuard::onBoot(255));
}

void test_boot_guard_tick() {
    const uint32_t D = BootGuard::DEADLINE_MS, S = BootGuard::STABLE_MS;
    TEST_ASSERT_EQUAL((int)Health::Wait, (int)BootGuard::onTick(0, 0, false));
    TEST_ASSERT_EQUAL((int)Health::Wait, (int)BootGuard::onTick(S, S - 1, true));
    TEST_ASSERT_EQUAL((int)Health::Confirm, (int)BootGuard::onTick(S + 5000, S, true));
    TEST_ASSERT_EQUAL((int)Health::Wait, (int)BootGuard::onTick(D - 1, 0, false));
    TEST_ASSERT_EQUAL((int)Health::Rollback, (int)BootGuard::onTick(D, 0, false));   // nunca hubo Wi-Fi
    TEST_ASSERT_EQUAL((int)Health::Confirm, (int)BootGuard::onTick(D, 0, true));     // se cayó la nube
}

void test_up_timer() {
    UpTimer t;
    TEST_ASSERT_EQUAL_UINT32(0, t.update(false, 1000));
    // Recién conectado: 0 en milisegundos pares e impares (con un bug anterior
    // en los pares daba 49 días y el firmware se confirmaba al instante)
    for (uint32_t now : {1000u, 1001u, 0u, 1u, 0xffffffffu, 0xfffffffeu}) {
        UpTimer fresh;
        TEST_ASSERT_EQUAL_UINT32(0, fresh.update(true, now));
        TEST_ASSERT_EQUAL((int)Health::Wait, (int)BootGuard::onTick(1000, fresh.update(true, now), true));
    }
    t.update(true, 2000);
    TEST_ASSERT_EQUAL_UINT32(5000, t.update(true, 7000));
    TEST_ASSERT_EQUAL_UINT32(0, t.update(false, 8000));
    TEST_ASSERT_EQUAL_UINT32(0, t.update(true, 9000));      // un corte vuelve a empezar
    TEST_ASSERT_EQUAL_UINT32(60000, t.update(true, 69000));
    UpTimer wrap;                                            // millis() da la vuelta a los 49 días
    wrap.update(true, 0xffffff00u);
    TEST_ASSERT_EQUAL_UINT32(0x200u, wrap.update(true, 0x100u));
}

int main() {
    UNITY_BEGIN();
    RUN_TEST(test_marker_found_in_any_chunking);
    RUN_TEST(test_marker_prefix_overlaps);
    RUN_TEST(test_marker_rejects_garbage);
    RUN_TEST(test_marker_ambiguous);
    RUN_TEST(test_version_parsing);
    RUN_TEST(test_judge);
    RUN_TEST(test_boot_guard_boot);
    RUN_TEST(test_boot_guard_tick);
    RUN_TEST(test_up_timer);
    return UNITY_END();
}
