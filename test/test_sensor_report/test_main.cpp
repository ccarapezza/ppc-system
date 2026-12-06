// Qué informa la placa de sus sensores hacia la nube:  pio test -e native
#include <unity.h>
#include <string>
#include "../../lib/ppc-thm/src/core/ThmReport.h"
#include "../../lib/ppc-temp/src/core/TempReport.h"

void setUp() {}
void tearDown() {}

static std::string text(JsonDocument& doc) {
    std::string out;
    serializeJson(doc, out);
    return out;
}

static bool mentions(const std::string& payload, const char* word) {
    return payload.find(word) != std::string::npos;
}

// ── Ambiente (DHT22) ─────────────────────────────────────────────────────────

static void test_thm_ok_reports_readings() {
    JsonDocument doc;
    thm::fillReport(doc.to<JsonObject>(), true, 24.5f, 61.0f, 1.2f, "EarlyFlower");
    TEST_ASSERT_TRUE(doc["sensorOk"].as<bool>());
    TEST_ASSERT_EQUAL_FLOAT(24.5f, doc["temperature"].as<float>());
    TEST_ASSERT_EQUAL_FLOAT(61.0f, doc["humidity"].as<float>());
    TEST_ASSERT_EQUAL_FLOAT(1.2f, doc["vpd"].as<float>());
    TEST_ASSERT_EQUAL_STRING("EarlyFlower", doc["stage"].as<const char*>());
}

// Una placa que arranca sin sensor: el servicio todavía tiene sus ceros
static void test_thm_failing_reports_only_the_state() {
    JsonDocument doc;
    thm::fillReport(doc.to<JsonObject>(), false, 0.0f, 0.0f, 0.0f, "DangerLow");
    TEST_ASSERT_EQUAL_STRING("{\"sensorOk\":false}", text(doc).c_str());
}

// El sensor falla después de haber leído bien: la lectura vieja tampoco sale
static void test_thm_failing_does_not_repeat_the_last_reading() {
    JsonDocument doc;
    thm::fillReport(doc.to<JsonObject>(), false, 24.5f, 61.0f, 1.2f, "EarlyFlower");
    TEST_ASSERT_EQUAL_STRING("{\"sensorOk\":false}", text(doc).c_str());
}

// La nube separa los mensajes por estas palabras (provision_device.py): si no
// están en el mensaje, el atributo no se toca y no se guarda ningún punto
static void test_thm_failing_has_none_of_the_words_the_cloud_looks_for() {
    JsonDocument doc;
    thm::fillReport(doc.to<JsonObject>(), false, 0.0f, 0.0f, 0.0f, "DangerLow");
    doc["time"]["time"] = "2026-12-06T19:40:34";
    std::string payload = text(doc);
    for (const char* word : {"\"temperature\"", "\"humidity\"", "\"vpd\"", "\"stage\""}) {
        TEST_ASSERT_FALSE_MESSAGE(mentions(payload, word), word);
    }
    TEST_ASSERT_TRUE(mentions(payload, "\"sensorOk\""));
}

// ── Sonda (DS18B20) ──────────────────────────────────────────────────────────

static void test_probe_ok_reports_the_temperature() {
    JsonDocument doc;
    temp::fillReport(doc.to<JsonObject>(), "probeTemperature", "probeOk", true, 21.5625f);
    TEST_ASSERT_TRUE(doc["probeOk"].as<bool>());
    TEST_ASSERT_EQUAL_FLOAT(21.5625f, doc["probeTemperature"].as<float>());
}

static void test_probe_failing_reports_only_the_state() {
    JsonDocument doc;
    temp::fillReport(doc.to<JsonObject>(), "probeTemperature", "probeOk", false, 0.0f);
    TEST_ASSERT_EQUAL_STRING("{\"probeOk\":false}", text(doc).c_str());
}

static void test_probe_failing_does_not_repeat_the_last_reading() {
    JsonDocument doc;
    temp::fillReport(doc.to<JsonObject>(), "probeTemperature", "probeOk", false, 21.5625f);
    TEST_ASSERT_EQUAL_STRING("{\"probeOk\":false}", text(doc).c_str());
}

// Las placas que sólo tienen la sonda usan los nombres de siempre
static void test_probe_default_names() {
    JsonDocument ok;
    temp::fillReport(ok.to<JsonObject>(), "temperature", "sensorOk", true, 19.0f);
    TEST_ASSERT_EQUAL_STRING("{\"temperature\":19,\"sensorOk\":true}", text(ok).c_str());

    JsonDocument failing;
    temp::fillReport(failing.to<JsonObject>(), "temperature", "sensorOk", false, 19.0f);
    TEST_ASSERT_EQUAL_STRING("{\"sensorOk\":false}", text(failing).c_str());
}

// Un 0 medido de verdad sí se informa: lo que decide es el estado del sensor
static void test_a_real_zero_is_reported() {
    JsonDocument doc;
    temp::fillReport(doc.to<JsonObject>(), "probeTemperature", "probeOk", true, 0.0f);
    TEST_ASSERT_EQUAL_STRING("{\"probeTemperature\":0,\"probeOk\":true}", text(doc).c_str());
}

int main() {
    UNITY_BEGIN();
    RUN_TEST(test_thm_ok_reports_readings);
    RUN_TEST(test_thm_failing_reports_only_the_state);
    RUN_TEST(test_thm_failing_does_not_repeat_the_last_reading);
    RUN_TEST(test_thm_failing_has_none_of_the_words_the_cloud_looks_for);
    RUN_TEST(test_probe_ok_reports_the_temperature);
    RUN_TEST(test_probe_failing_reports_only_the_state);
    RUN_TEST(test_probe_failing_does_not_repeat_the_last_reading);
    RUN_TEST(test_probe_default_names);
    RUN_TEST(test_a_real_zero_is_reported);
    return UNITY_END();
}
