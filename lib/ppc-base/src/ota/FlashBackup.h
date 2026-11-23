#ifndef PPC_OTA_FLASH_BACKUP_H
#define PPC_OTA_FLASH_BACKUP_H

#include <Arduino.h>
#include <functional>

namespace ota {

// Copia del firmware que está corriendo, para poder volver atrás. El ESP8266
// no tiene doble partición, pero en 4 MB sobra lugar:
//
//   0x000000  firmware en uso (máx. 1 MB)
//   0x100000  copia de respaldo (1 MB)
//   0x200000  zona donde el core baja el firmware nuevo (pegada al final)
//   0x300000  LittleFS (1 MB)
class FlashBackup {
public:
    // Copia el firmware en uso a la zona de respaldo y verifica la copia
    static bool save(uint32_t& size, String& md5, const std::function<void()>& tick);
    static bool isValid(uint32_t size, const String& md5);
    // Deja pedida la restauración: la hace el cargador en el próximo arranque
    static void scheduleRestore(uint32_t size);
    // ¿La placa tiene lugar para todo esto?
    static bool supported();

private:
    static const uint32_t ADDR = 0x100000;
    static const uint32_t MAX_SIZE = 0x100000;
    static String md5Of(uint32_t addr, uint32_t size, const std::function<void()>& tick);
};

}  // namespace ota

#endif
