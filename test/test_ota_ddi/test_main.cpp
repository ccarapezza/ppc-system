// Interpretación de las respuestas de hawkBit:  pio test -e native
// Los JSON "reales" son respuestas de hawkBit 1.2.0 (con otra MAC).
#include <unity.h>
#include "../../lib/ppc-base/src/ota/core/DdiParser.h"

using namespace ota;

void setUp() {}
void tearDown() {}

static const char* REAL_POLL = R"({"config":{"polling":{"sleep":"00:05:00"}},"_links":{"deploymentBase":{"href":"https://192.0.2.10:8443/DEFAULT/controller/v1/AABBCCDDEEFF/deploymentBase/1?c=411599879"},"configData":{"href":"https://192.0.2.10:8443/DEFAULT/controller/v1/AABBCCDDEEFF/configData"}}})";
static const char* REAL_DEPLOYMENT = R"({"id":"1","deployment":{"download":"forced","update":"forced","chunks":[{"part":"os","version":"1.1.1","name":"ppc-sim","artifacts":[{"filename":"ppc-sim-1.1.1.bin","hashes":{"sha1":"7b","md5":"f1","sha256":"6e"},"size":604612,"_links":{"download-http":{"href":"https://192.0.2.10:8443/DEFAULT/controller/v1/AABBCCDDEEFF/softwaremodules/1/artifacts/ppc-sim-1.1.1.bin"},"md5sum-http":{"href":"https://x/y"}}}]}]}})";

void test_href_path() {
    TEST_ASSERT_EQUAL_STRING("/a/b?c=1", hrefPath("https://host:8443/a/b?c=1").c_str());
    TEST_ASSERT_EQUAL_STRING("/a", hrefPath("http://host/a").c_str());
    TEST_ASSERT_EQUAL_STRING("/a", hrefPath("/a").c_str());
    // Otro servidor: se usa sólo el camino, la credencial no sale a ningún lado
    TEST_ASSERT_EQUAL_STRING("/robar", hrefPath("https://atacante.example/robar").c_str());
    for (const char* bad : {"", "a/b", "https://host", "//atacante.example/x", "https://h//x",
                            "/a b", "/a\r\nX-Inyectada: 1", "/a\tb"}) {
        TEST_ASSERT_EQUAL_STRING_MESSAGE("", hrefPath(bad).c_str(), bad);
    }
    TEST_ASSERT_EQUAL_STRING("", hrefPath(nullptr).c_str());
}

void test_sleep() {
    TEST_ASSERT_EQUAL_UINT32(300, parseSleep("00:05:00"));
    TEST_ASSERT_EQUAL_UINT32(86399, parseSleep("23:59:59"));
    for (const char* bad : {"", "5", "00:05", "00:60:00", "00:00:60", "a:b:c", "00:05:00x", "9999:00:00"}) {
        TEST_ASSERT_EQUAL_UINT32_MESSAGE(0, parseSleep(bad), bad);
    }
    TEST_ASSERT_EQUAL_UINT32(0, parseSleep(nullptr));
}

void test_poll() {
    PollInfo p;
    TEST_ASSERT_TRUE(parsePoll(REAL_POLL, p));
    TEST_ASSERT_EQUAL_UINT32(300, p.sleepS);
    TEST_ASSERT_EQUAL_STRING("/DEFAULT/controller/v1/AABBCCDDEEFF/deploymentBase/1?c=411599879", p.deployment.c_str());
    TEST_ASSERT_EQUAL_STRING("/DEFAULT/controller/v1/AABBCCDDEEFF/configData", p.configData.c_str());
    TEST_ASSERT_EQUAL_STRING("", p.cancel.c_str());

    PollInfo idle;
    TEST_ASSERT_TRUE(parsePoll(R"({"config":{"polling":{"sleep":"01:00:00"}}})", idle));
    TEST_ASSERT_EQUAL_UINT32(3600, idle.sleepS);
    TEST_ASSERT_TRUE(idle.deployment.empty());

    PollInfo bad;
    for (const char* json : {"", "<html>502</html>", "{\"config\":"}) TEST_ASSERT_FALSE(parsePoll(json, bad));
}

void test_deployment_real() {
    Deployment d;
    TEST_ASSERT_NULL(parseDeployment(REAL_DEPLOYMENT, d));
    TEST_ASSERT_EQUAL_STRING("1", d.action.c_str());
    TEST_ASSERT_EQUAL_UINT32(604612, d.size);
    TEST_ASSERT_TRUE(d.allowed);
    TEST_ASSERT_EQUAL_STRING("/DEFAULT/controller/v1/AABBCCDDEEFF/softwaremodules/1/artifacts/ppc-sim-1.1.1.bin", d.path.c_str());
}

static std::string with(const char* from, const char* to) {
    std::string s(REAL_DEPLOYMENT);
    size_t at = s.find(from);
    TEST_ASSERT_TRUE_MESSAGE(at != std::string::npos, from);
    return s.replace(at, strlen(from), to);
}

void test_deployment_waits() {
    for (auto json : {with("\"download\":\"forced\"", "\"download\":\"skip\""),
                      with("\"update\":\"forced\"", "\"update\":\"skip\""),
                      with("\"chunks\"", "\"maintenanceWindow\":\"unavailable\",\"chunks\"")}) {
        Deployment d;
        TEST_ASSERT_NULL(parseDeployment(json.c_str(), d));
        TEST_ASSERT_FALSE(d.allowed);
    }
    Deployment d;
    TEST_ASSERT_NULL(parseDeployment(with("\"chunks\"", "\"maintenanceWindow\":\"available\",\"chunks\"").c_str(), d));
    TEST_ASSERT_TRUE(d.allowed);
}

void test_deployment_rejects() {
    for (auto json : {std::string(""), std::string("{}"), std::string("no es json"),
                      with("\"id\":\"1\"", "\"id\":\"../1\""),
                      with("\"id\":\"1\"", "\"id\":\"\""),
                      with("604612", "0"), with("604612", "100"), with("604612", "1048577"), with("604612", "-5"),
                      with("\"chunks\":[", "\"chunks\":[{\"artifacts\":[]},"),
                      with("\"artifacts\":[", "\"artifacts\":[{},"),
                      with("\"download-http\"", "\"otro\""),
                      with("https://192.0.2.10:8443/DEFAULT", "ftp:relativo")}) {
        Deployment d;
        TEST_ASSERT_NOT_NULL_MESSAGE(parseDeployment(json.c_str(), d), json.c_str());
    }
}

int main() {
    UNITY_BEGIN();
    RUN_TEST(test_href_path);
    RUN_TEST(test_sleep);
    RUN_TEST(test_poll);
    RUN_TEST(test_deployment_real);
    RUN_TEST(test_deployment_waits);
    RUN_TEST(test_deployment_rejects);
    return UNITY_END();
}
