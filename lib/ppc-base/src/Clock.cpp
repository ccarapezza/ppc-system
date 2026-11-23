#include <Arduino.h>
#include <Wire.h>
#include <RtcDS1307.h>
#include <PpcConnection.h>
#include <NTPClient.h>
#include <WiFiUdp.h>
#include "Clock.h"
#include "Log.h"

extern Log logger;

WiFiUDP ntpUDP;

#define NTP_SERVER "2.ar.pool.ntp.org"
#define RTC_I2C_ADDR 0x68
#define RTC_RESYNC_INTERVAL 600000UL // re-leer el chip cada 10 min (corrige deriva de millis)

NTPClient timeClient(ntpUDP, NTP_SERVER, 0, 60000); // offset applied dynamically

Clock *Clock::instance = nullptr;

// La hora "de verdad" vive en RAM (_epochAtSync + millis transcurridos).
// El chip RTC, NTP y el seteo manual son fuentes que la sincronizan; el chip
// ademas la persiste entre cortes de energia. Sin chip, todo sigue funcionando.

Clock::Clock() : Rtc(tWire),
    _ntpEnabled(true),
    _ntpSynced(false),
    _lastNtpSyncEpoch(0),
    _timeZoneOffset(-3),
    _rtcPresent(false),
    _timeValid(false),
    _epochAtSync(0),
    _millisAtSync(0),
    _lastChipSync(0)
{
    tWire.begin();
}

Clock::~Clock() {}

Clock &Clock::getInstance()
{
    if (instance == nullptr) {
        instance = new Clock();
    }
    return *instance;
}

void Clock::start()
{
    logger.logf_P(LOG_INFO, PSTR("Starting clock..."));

    tWire.beginTransmission(RTC_I2C_ADDR);
    _rtcPresent = (tWire.endTransmission() == 0);

    if (_rtcPresent) {
        Rtc.Begin();
        Rtc.SetIsRunning(true);
        if (Rtc.IsDateTimeValid()) {
            syncSoftClock(Rtc.GetDateTime().Unix32Time());
            logger.logf_P(LOG_INFO, PSTR("RTC found at 0x%02X, time restored from chip"), RTC_I2C_ADDR);
        } else {
            // Comportamiento historico: chip presente pero sin hora -> compile time
            RtcDateTime compiled = RtcDateTime(__DATE__, __TIME__);
            Rtc.SetDateTime(compiled);
            syncSoftClock(compiled.Unix32Time());
            logger.logf_P(LOG_ERR, PSTR("RTC found at 0x%02X but time invalid, reset to compile time"), RTC_I2C_ADDR);
        }
    } else {
        logger.logf_P(LOG_INFO, PSTR("No RTC detected at 0x%02X, using software clock (NTP/manual)"), RTC_I2C_ADDR);
    }

    logger.logf_P(LOG_INFO, PSTR("Clock started!"));
}

void Clock::run(PpcConnection *ppcConn)
{
    rollForward();

    // Con chip presente, la hora de referencia es su cristal (mucho mas preciso
    // que millis del ESP): re-sincronizar periodicamente el reloj en RAM
    if (_rtcPresent && millis() - _lastChipSync >= RTC_RESYNC_INTERVAL) {
        _lastChipSync = millis();
        if (Rtc.IsDateTimeValid()) {
            syncSoftClock(Rtc.GetDateTime().Unix32Time());
        }
    }

    if (_ntpEnabled && ppcConn != NULL && ppcConn->getCurrentState()->getType() == CONNECTED) {
        withInternet();
    } else {
        withoutInternet();
    }
}

String Clock::getCurrentDate()
{
    uint32_t epoch = softEpoch();
    if (epoch == 0) {
        // Sin hora valida todavia (sin chip y sin sync): la UI lo maneja
        return "RTC error";
    }
    RtcDateTime now;
    now.InitWithUnix32Time(epoch);
    char datestring[20];
    snprintf_P(datestring,
               countof(datestring),
               PSTR("%02u/%02u/%04u %02u:%02u:%02u"),
               now.Month(),
               now.Day(),
               now.Year(),
               now.Hour(),
               now.Minute(),
               now.Second());
    return String(datestring);
}

RtcDateTime Clock::getCurrentDateTime()
{
    uint32_t epoch = softEpoch();
    if (epoch == 0) {
        return RtcDateTime(0, 0, 0, 0, 0, 0);
    }
    RtcDateTime now;
    now.InitWithUnix32Time(epoch);
    return now;
}

void Clock::setNtpEnabled(bool enabled)
{
    _ntpEnabled = enabled;
    if (!enabled) {
        _ntpSynced = false;
    }
}

bool Clock::isNtpEnabled() const { return _ntpEnabled; }

void Clock::setTimeZoneOffset(int8_t offsetHours)
{
    _timeZoneOffset = offsetHours;
    // Force re-sync on next run() call
    _ntpSynced = false;
}

int8_t Clock::getTimeZoneOffset() const { return _timeZoneOffset; }

bool Clock::isNtpSynced() const { return _ntpSynced; }

uint32_t Clock::getLastNtpSyncEpoch() const { return _lastNtpSyncEpoch; }

void Clock::setManualTime(uint16_t year, uint8_t month, uint8_t day,
                          uint8_t hour, uint8_t minute, uint8_t second)
{
    _ntpEnabled = false;
    _ntpSynced = false;
    RtcDateTime dt(year, month, day, hour, minute, second);
    syncSoftClock(dt.Unix32Time());
    if (_rtcPresent) {
        Rtc.SetDateTime(dt);
    }
    logger.logf_P(LOG_INFO, PSTR("Manual time set: %02u/%02u/%04u %02u:%02u:%02u"),
                month, day, year, hour, minute, second);
}

void Clock::withInternet()
{
    timeClient.setTimeOffset((long)_timeZoneOffset * 3600L);
    bool timeUpdated = timeClient.update();
    if (timeUpdated) {
        uint32_t epoch = timeClient.getEpochTime();
        syncSoftClock(epoch);
        if (_rtcPresent) {
            RtcDateTime time;
            time.InitWithUnix32Time(epoch);
            Rtc.SetDateTime(time);
        }
        _ntpSynced = true;
        _lastNtpSyncEpoch = epoch;
        logger.logf_P(LOG_INFO, PSTR("NTP sync OK, epoch: %lu"), (unsigned long)epoch);
    }
}

void Clock::withoutInternet() {}

// ── Reloj por software ────────────────────────────────────────────────────────

void Clock::syncSoftClock(uint32_t localEpoch)
{
    _epochAtSync = localEpoch;
    _millisAtSync = millis();
    _timeValid = true;
}

// Acumula los millis transcurridos sobre el epoch de referencia. Se llama en
// cada run(), asi el delta nunca se acerca al overflow de millis() (~49 dias).
void Clock::rollForward()
{
    if (!_timeValid) return;
    unsigned long elapsed = millis() - _millisAtSync;
    if (elapsed >= 1000UL) {
        uint32_t secs = elapsed / 1000UL;
        _epochAtSync += secs;
        _millisAtSync += secs * 1000UL;
    }
}

uint32_t Clock::softEpoch()
{
    rollForward();
    return _timeValid ? _epochAtSync : 0;
}
