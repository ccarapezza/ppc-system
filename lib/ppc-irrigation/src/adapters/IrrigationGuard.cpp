#include "IrrigationGuard.h"

#if defined(ESP32)
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>

// Memoria que el ESP32 conserva al reiniciarse y pierde al cortar la luz
struct PulseMark { uint32_t magic; uint32_t planned; uint32_t elapsed; uint32_t at; };
static const uint32_t MARK_MAGIC = 0x21E60A01;
static RTC_NOINIT_ATTR PulseMark mark;

static const uint32_t ARM = 1;
static const uint32_t DISARM = 2;

static void guardTask(void* arg) { static_cast<IrrigationGuard*>(arg)->run(); }

IrrigationGuard::IrrigationGuard(irrigation::IrrigationService& service) : _service(service) {}

void IrrigationGuard::begin() {
    if (mark.magic == MARK_MAGIC && mark.planned > 0 && mark.planned <= irrigation::IrrigationService::MAX_SECONDS) {
        _service.recordRestart(mark.planned, mark.elapsed, mark.at);
    }
    mark.magic = 0;
    TaskHandle_t handle = nullptr;
    xTaskCreate(guardTask, "riego-guard", 4096, this, 2, &handle);
    _task = handle;
}

void IrrigationGuard::run() {
    bool armed = false;
    TickType_t deadline = 0;
    for (;;) {
        TickType_t wait = portMAX_DELAY;
        if (armed) {
            int32_t left = (int32_t)(deadline - xTaskGetTickCount());
            wait = left > 0 ? (TickType_t)left : 0;
        }
        uint32_t order = 0;
        if (xTaskNotifyWait(0, 0xFFFFFFFF, &order, wait) == pdTRUE) {
            if (order & DISARM) armed = false;
            if (order & ARM) {  // un pulso nuevo (si vino con un DISARM pegado, gana el pulso)
                armed = true;
                deadline = xTaskGetTickCount() + pdMS_TO_TICKS(_waitMs);
            }
        } else if (armed) {
            armed = false;
            _service.guardExpired();  // venció el plazo: cierra si sigue abierta
        }
    }
}

void IrrigationGuard::arm(uint32_t totalSeconds, uint32_t epoch) {
    mark = {MARK_MAGIC, totalSeconds, 0, epoch};
    _waitMs = totalSeconds * 1000UL + irrigation::IrrigationService::GUARD_MARGIN_MS;
    if (_task) xTaskNotify(static_cast<TaskHandle_t>(_task), ARM, eSetBits);
}

void IrrigationGuard::progress(uint32_t elapsedSeconds) {
    if (mark.magic == MARK_MAGIC) mark.elapsed = elapsedSeconds;
}

void IrrigationGuard::disarm() {
    mark.magic = 0;
    if (_task) xTaskNotify(static_cast<TaskHandle_t>(_task), DISARM, eSetBits);
}

#else  // ESP8266: sin tareas ni memoria que sobreviva al reinicio

IrrigationGuard::IrrigationGuard(irrigation::IrrigationService& service) : _service(service) {}
void IrrigationGuard::begin() {}
void IrrigationGuard::run() {}
void IrrigationGuard::arm(uint32_t, uint32_t) {}
void IrrigationGuard::progress(uint32_t) {}
void IrrigationGuard::disarm() {}

#endif
