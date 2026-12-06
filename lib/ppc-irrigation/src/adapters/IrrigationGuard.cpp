#include "IrrigationGuard.h"

#if defined(ESP32)
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>

// Memoria que el ESP32 conserva al reiniciarse y pierde al cortar la luz
struct OpenMark { uint32_t magic; uint32_t seq; uint32_t elapsed; };
static const uint32_t MARK_MAGIC = 0x21E60A02;  // cambia si cambia la estructura
static RTC_NOINIT_ATTR OpenMark openMark;

static const uint32_t ARM = 1;
static const uint32_t DISARM = 2;

static void guardTask(void* arg) { static_cast<IrrigationGuard*>(arg)->run(); }

IrrigationGuard::IrrigationGuard(irrigation::IrrigationService& service) : _service(service) {}

irrigation::RestartMark IrrigationGuard::begin() {
    irrigation::RestartMark found;
    if (openMark.magic == MARK_MAGIC) {
        found.seq = openMark.seq;
        found.elapsed = openMark.elapsed;
    }
    openMark.magic = 0;
    TaskHandle_t handle = nullptr;
    xTaskCreate(guardTask, "riego-guard", 4096, this, 2, &handle);
    _task = handle;
    return found;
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

void IrrigationGuard::mark(uint32_t seq) {
    openMark = {MARK_MAGIC, seq, 0};
}

void IrrigationGuard::arm(uint32_t totalSeconds) {
    _waitMs = totalSeconds * 1000UL + irrigation::IrrigationService::GUARD_MARGIN_MS;
    if (_task) xTaskNotify(static_cast<TaskHandle_t>(_task), ARM, eSetBits);
}

void IrrigationGuard::progress(uint32_t elapsedSeconds) {
    if (openMark.magic == MARK_MAGIC) openMark.elapsed = elapsedSeconds;
}

void IrrigationGuard::disarm() {
    openMark.magic = 0;
    if (_task) xTaskNotify(static_cast<TaskHandle_t>(_task), DISARM, eSetBits);
}

#else  // ESP8266: sin tareas ni memoria que sobreviva al reinicio

IrrigationGuard::IrrigationGuard(irrigation::IrrigationService& service) : _service(service) {}
irrigation::RestartMark IrrigationGuard::begin() { return irrigation::RestartMark(); }
void IrrigationGuard::run() {}
void IrrigationGuard::mark(uint32_t) {}
void IrrigationGuard::arm(uint32_t) {}
void IrrigationGuard::progress(uint32_t) {}
void IrrigationGuard::disarm() {}

#endif
