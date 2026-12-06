# Riego por pulsos — plan de trabajo (firmware 1.4.0)

Implementa [spec-1.4.md](spec-1.4.md). Cada paso termina con una verificación; no se pasa al siguiente si falla.

## Dónde va cada cosa

```
lib/ppc-irrigation/               módulo nuevo (convención de docs/adding-a-module.md)
  src/core/Dosing.h               mL ↔ segundos (puro)
  src/core/ports/ValvePort.h      abrir, cerrar, ¿abierta?
  src/core/IrrigationService.*    el pulso y sus reglas (puro: se prueba en la PC)
  src/adapters/OutputValve.h      ValvePort sobre una salida de la placa
  src/adapters/IrrigationStorage.*    /irrigation.json (caudal y goteros)
  src/adapters/IrrigationGuard.*      guardián y marca de "pulso en curso" (ESP32)
  src/adapters/IrrigationController.* HTTP
  src/adapters/IrrigationMqttAdapter.* MQTT
  src/IrrigationModule.*          el módulo
test/test_irrigation/             pruebas del núcleo
src/devices/riego-c3/             el módulo conectado a la salida 0; pantalla de riego
infra/openremote/poc/provision_device.py   atributos irrigation0*
infra/factory/board.py            --irrigation en el alta
ppc-web-portal/src/               panel Riego
web-vite-full/src/                tarjeta Riego en Inicio
```

## Pasos

| # | Qué | Verificación |
|---|---|---|
| 1 | Núcleo: `Dosing`, `ValvePort`, `IrrigationService` | `pio test -e native`: conversión, arranque, corte, fin, tope, rechazos, interrupción, guardián, reinicio |
| 2 | Adaptadores y módulo; `PpcApplication::holdUpdates`; conexión en `main_riego_c3.cpp`; pantalla OLED | Compilan `ppc-riego-c3` y todas las placas ESP8266 |
| 3 | Banco, C3 de pruebas por USB (sin relés: la salida se ve en el estado y en el registro) | Por HTTP: pulso por segundos y por mL, corte, ajustes, rechazos; duración medida ±1 s; reinicio en medio → salida apagada y `restart`; guardián con el programa principal trabado a propósito (variante de prueba) |
| 4 | OpenRemote: atributos y alta | `provision_device.py --irrigation` en "C3 de pruebas"; escribir `irrigation0Seconds`/`Ml`/`Lph`/`Drippers` y leer el estado de vuelta |
| 5 | Portal: tipos, lectura de atributos, órdenes, panel Riego | `pnpm lint` y `pnpm build`; con Playwright y el usuario de `.secrets`: regar por cantidad y por tiempo, cuenta regresiva, cortar, cambiar ajustes. Para eso el C3 de pruebas se vincula a esa cuenta |
| 6 | Página de la placa: API y tarjeta Riego en Inicio | `pnpm build`; grabada en el C3 de pruebas (hay que volver a darlo de alta: grabar la página borra su memoria) y probada desde la red local |
| 7 | Documentación: `docs/api-reference.md`, `docs/riego/` | — |
| 8 | Entrega | Ver abajo |

## Entrega (autorizada: todo, incluida Riego C3)

1. `VERSION` 1.4.0. Commits por capa y push a `feat/base-platform`.
2. Portal: `infra/vps/deploy.sh`.
3. Atributos de riego en "Riego C3" (`provision_device.py --irrigation`).
4. `ota.py release ppc-riego-c3`; asignar al C3 de pruebas y verificar un pulso completo desde el portal con la 1.4.0 instalada por Wi-Fi.
5. Asignar a "Riego C3" y verificar que queda en línea con la 1.4.0 y el riego en reposo.
6. Informe en `docs/riego/informe-1.4.md`.

## Cuidados

- **En "Riego C3" no se dispara ningún pulso**: maneja la válvula real y no hay nadie mirando. Ahí sólo se verifica versión, conexión y riego en reposo.
- La página local de "Riego C3" no cambia: no se actualiza por Wi-Fi.
- El despliegue del portal sube todo `infra/vps`, `ppc-backend` y `ppc-web-portal`; de esos, esta versión sólo cambia el portal.
- No se toca el resto del VPS ni las reglas de OpenRemote.
