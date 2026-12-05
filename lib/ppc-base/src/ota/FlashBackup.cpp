#if defined(ESP8266)  // la OTA del ESP32 es otra: ver OtaServiceEsp32.cpp
#include "FlashBackup.h"
#include <MD5Builder.h>
#include <eboot_command.h>
#include <flash_hal.h>
#include <memory>

namespace ota {

static const uint32_t SECTOR = 4096;

bool FlashBackup::supported() {
    uint32_t sketch = ESP.getSketchSize();
    return ESP.getFlashChipRealSize() >= 4UL * 1024 * 1024
        && FS_PHYS_ADDR >= ADDR + 2 * MAX_SIZE
        && sketch > 0 && sketch <= MAX_SIZE;
}

String FlashBackup::md5Of(uint32_t addr, uint32_t size, const std::function<void()>& tick) {
    std::unique_ptr<uint32_t[]> buf(new (std::nothrow) uint32_t[256]);
    if (!buf) return "";
    MD5Builder md5;
    md5.begin();
    for (uint32_t off = 0; off < size; off += 1024) {
        uint32_t n = size - off < 1024 ? size - off : 1024;
        if (!ESP.flashRead(addr + off, buf.get(), (n + 3) & ~3u)) return "";
        md5.add(reinterpret_cast<uint8_t*>(buf.get()), n);
        if ((off & 0x7fff) == 0) { tick(); yield(); }
    }
    md5.calculate();
    return md5.toString();
}

bool FlashBackup::save(uint32_t& size, String& md5, const std::function<void()>& tick) {
    if (!supported()) return false;
    size = ESP.getSketchSize();
    md5 = md5Of(0, size, tick);
    if (md5.length() != 32) return false;
    if (isValid(size, md5)) return true;  // ya estaba respaldado éste mismo

    std::unique_ptr<uint32_t[]> buf(new (std::nothrow) uint32_t[SECTOR / 4]);
    if (!buf) return false;
    for (uint32_t off = 0; off < size; off += SECTOR) {
        if (!ESP.flashRead(off, buf.get(), SECTOR)) return false;
        if (!ESP.flashEraseSector((ADDR + off) / SECTOR)) return false;
        if (!ESP.flashWrite(ADDR + off, buf.get(), SECTOR)) return false;
        tick();
        yield();
    }
    buf.reset();
    return md5Of(ADDR, size, tick) == md5;
}

bool FlashBackup::isValid(uint32_t size, const String& md5) {
    if (size == 0 || size > MAX_SIZE || md5.length() != 32) return false;
    return md5Of(ADDR, size, [] {}) == md5;
}

void FlashBackup::scheduleRestore(uint32_t size) {
    eboot_command cmd;
    memset(&cmd, 0, sizeof(cmd));
    cmd.action = ACTION_COPY_RAW;
    cmd.args[0] = ADDR;
    cmd.args[1] = 0;
    cmd.args[2] = size;
    eboot_command_write(&cmd);
}

}  // namespace ota
#endif  // ESP8266
