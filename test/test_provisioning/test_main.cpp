// Configuración que se graba en cada placa:  pio test -e native
#include <unity.h>
#include "../../lib/ppc-base/src/core/Provisioning.h"

void setUp() {}
void tearDown() {}

static const std::string KEY(64, 'a');
static std::string json(const std::string& mqtt, const std::string& key, const std::string& rest = "") {
    return "{\"mqtt\":\"" + mqtt + "\",\"key\":\"" + key + "\"" + rest + "}";
}
static const std::string OTA = ",\"ota\":\"https://ota.example:8443\",\"token\":\"0123456789abcdef\"";

static void ok(const std::string& s, Provisioning& p) { const char* e = provisioning::parse(s.c_str(), p); TEST_ASSERT_NULL_MESSAGE(e, s.c_str()); }
static void bad(const std::string& s) {
    Provisioning p;
    p.mqttHost = "anterior";
    TEST_ASSERT_NOT_NULL_MESSAGE(provisioning::parse(s.c_str(), p), s.c_str());
    TEST_ASSERT_EQUAL_STRING("anterior", p.mqttHost.c_str());  // un error no pisa lo que había
}

void test_valid() {
    Provisioning p;
    ok(json("mqtt.example:8883", KEY, OTA), p);
    TEST_ASSERT_EQUAL_STRING("mqtt.example", p.mqttHost.c_str());
    TEST_ASSERT_EQUAL_UINT16(8883, p.mqttPort);
    TEST_ASSERT_TRUE(p.hasMqtt());
    TEST_ASSERT_TRUE(p.hasOta());
    Provisioning noOta;
    ok(json("192.0.2.10:1", KEY), noOta);
    TEST_ASSERT_TRUE(noOta.hasMqtt());
    TEST_ASSERT_FALSE(noOta.hasOta());
    ok(json("h:65535", std::string(32, 'Z')), p);
}

void test_round_trip() {
    Provisioning a, b;
    ok(json("mqtt.example:8883", KEY, OTA), a);
    JsonDocument doc;
    provisioning::serialize(a, doc);
    std::string out;
    serializeJson(doc, out);
    ok(out, b);
    TEST_ASSERT_EQUAL_STRING(a.mqttHost.c_str(), b.mqttHost.c_str());
    TEST_ASSERT_EQUAL_STRING(a.mqttKey.c_str(), b.mqttKey.c_str());
    TEST_ASSERT_EQUAL_STRING(a.otaUrl.c_str(), b.otaUrl.c_str());
    TEST_ASSERT_EQUAL_STRING(a.otaToken.c_str(), b.otaToken.c_str());
}

void test_bad_json() {
    for (const char* s : {"", "{", "[]", "null", "\"x\"", "5", "{}"}) bad(s);
}

void test_bad_server() {
    for (const char* h : {"", "mqtt.example", "mqtt.example:", ":8883", "h:0", "h:65536", "h:99999", "h:123456", "h:-1", "h:80x",
                          "a b:8883", "mqtt://h:8883", "h:1:2", ".h:1", "-h:1", "h\\n:1", "h/x:1"}) bad(json(h, KEY));
    bad(json(std::string(101, 'a') + ":1", KEY));
}

void test_bad_key() {
    for (const std::string& k : {std::string(), std::string(31, 'a'), std::string(65, 'a'), std::string(31, 'a') + " ",
                                 std::string(31, 'a') + "\\n", std::string(31, 'a') + "\\u0000"}) bad(json("h:1", k));
    bad("{\"mqtt\":\"h:1\",\"key\":12345678901234567890123456789012}");
}

void test_bad_ota() {
    for (const char* r : {",\"ota\":\"https://h:1\"", ",\"token\":\"0123456789abcdef\"",
                          ",\"ota\":\"http://h:1\",\"token\":\"0123456789abcdef\"", ",\"ota\":\"https://h\",\"token\":\"0123456789abcdef\"",
                          ",\"ota\":\"https://h:1/x\",\"token\":\"0123456789abcdef\"", ",\"ota\":\"https://u@h:1\",\"token\":\"0123456789abcdef\"",
                          ",\"ota\":\"https://h:1\",\"token\":\"corto\""}) bad(json("h:1", KEY, r));
}

int main() {
    UNITY_BEGIN();
    RUN_TEST(test_valid);
    RUN_TEST(test_round_trip);
    RUN_TEST(test_bad_json);
    RUN_TEST(test_bad_server);
    RUN_TEST(test_bad_key);
    RUN_TEST(test_bad_ota);
    return UNITY_END();
}
