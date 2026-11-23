# Actualización remota del firmware (OTA)

[hawkBit](https://eclipse.dev/hawkbit/) publica las versiones y las placas las
bajan solas. El código de la placa está en `lib/ppc-base/src/ota/`.

## Cómo funciona

1. `ota.py release ENV` compila, **firma** y publica una versión.
2. Se asigna a una placa (`ota.py assign`) o a un grupo con un *rollout* desde
   la consola, empezando siempre por pocas.
3. Cada placa consulta cada tanto por HTTPS con **su propia credencial**.
4. Guarda una copia del firmware actual, baja el nuevo y comprueba, antes de
   instalar: la firma, que sea **de su modelo** y que sea **más nuevo**.
5. Reinicia y queda en observación. Si se reinicia solo 3 veces, o en 10
   minutos no logra conectarse al Wi-Fi, **vuelve sola a la copia**.
6. hawkBit la da por actualizada recién cuando el firmware nuevo estuvo un
   minuto conectado.

Aunque alguien tome control de hawkBit o de la red, no puede instalar nada: sin
la clave privada de firma las placas lo rechazan.

## Puesta en marcha

Requiere el stack de `infra/openremote/` levantado (usa su PostgreSQL).

```bash
BOARD_HOSTS=<IP de la PC>,ota.cc-lab.space,mqtt.cc-lab.space ./setup.sh   # nombres con los que las placas ven los servidores
docker compose up -d
./ota.py init                                        # consulta cada 15 min, credencial por placa
./ota.py trust                                       # claves públicas -> firmware (recompilar)
```

- Consola: http://127.0.0.1:8088 (usuario `admin`, clave en `.env`).
- API de las placas: `https://<host>:8443`. Es lo único que sale a la red; la
  consola y la API de gestión escuchan sólo en `127.0.0.1`.

## Uso

Las placas se dan de alta con `infra/factory/board.py register` (credencial
MQTT, hawkBit, OpenRemote y grabado por USB, todo junto).

```bash
./ota.py release ppc-board                     # versión: archivo VERSION de la raíz
./ota.py assign AABBCCDDEEFF ppc-board 1.2.0   # primero UNA placa
./ota.py status
```

## Claves (`~/.ppc-ota-keys`)

| Archivo | Para qué | Si se pierde | Si se filtra |
|---|---|---|---|
| `sign-primary.key` | firmar el firmware | usar la de respaldo | se puede instalar firmware ajeno si además toman el servidor |
| `sign-backup.key` | repuesto de la anterior | ninguna placa afectada | ídem |
| `ca.key` | firmar el certificado de los servidores (MQTT y OTA) | al vencer, las placas no se conectan | se puede hacer pasar por el servidor: recibir datos y mandar órdenes (no instalar firmware) |

**Respaldarlas fuera de la PC antes de vender la primera placa**, y guardar
`sign-backup.key` en otro lugar. Sin ninguna de las dos claves de firma, las
placas vendidas no se pueden actualizar nunca más. Las placas sólo aceptan las
claves que tenían compiladas: cambiarlas después requiere una actualización
firmada con las viejas.

## Límites

- **Corte de luz al instalar.** El cargador del ESP8266 copia el firmware nuevo
  durante unos 4 segundos. Si se corta la luz justo ahí, la placa no arranca y
  hay que grabarla por USB. La vuelta atrás no cubre ese caso.
- **Sólo el firmware.** La página web de la placa está en LittleFS, junto con
  la configuración del cliente, y no se actualiza por acá.
- **`ota.` no puede pasar por el proxy ni el túnel de Cloudflare.** El TLS entra
  en la RAM del ESP8266 sólo con fragmentos chicos (MFLN), y Cloudflare no los
  acepta. Tiene que ser un registro DNS directo al servidor.
- **No se puede volver a una versión vieja** desde el servidor. Si hace falta,
  se publica el código viejo con un número de versión nuevo.

## Pruebas

```bash
pio test -e native                 # decisiones de la placa (identidad, versiones, vuelta atrás, hawkBit)
python3 infra/hawkbit/test_ota.py  # firma
PLATFORMIO_BUILD_FLAGS=-DPPC_TEST_FAULT=1 pio run -e ppc-sim   # firmware roto a propósito
```
