# Registro de riegos, historial y sesión — plan de trabajo (firmware 1.5.0)

Implementa [spec-1.5.md](spec-1.5.md). Cada etapa termina con una verificación; no se pasa a la siguiente si falla.

## Qué se actualiza

| Pieza | Cambio |
|---|---|
| Portal (`ppc-web-portal`) | Dos despliegues: sesión y confirmación; después historial |
| Keycloak | Sólo configuración (`setup_keycloak.py`), sin reinicio |
| OpenRemote | Un reinicio del manager por dos variables nuevas; placas re-provisionadas |
| Firmware | Sólo `ppc-riego-c3` 1.5.0, por Wi-Fi: C3 de pruebas y después Riego C3 |
| Página de la placa | Cambia el código; llega a las placas cuando se graben por USB |

## Dónde va cada cosa

```
lib/ppc-irrigation/
  src/core/IrrigationJournal.h      el registro: abrir, cerrar, reenvíos (puro)
  src/core/JournalJson.h            el evento hacia la nube y el archivo de la placa (puro)
  src/core/IrrigationService.h      origen del riego, apertura directa, recuperación tras un reinicio
  src/adapters/IrrigationLogStorage.*   /irrigation-log.json, escritura atómica
  src/adapters/IrrigationGuard.*    la marca de «válvula abierta» lleva el número del riego
  src/adapters/IrrigationController.*   GET /irrigation/log
  src/IrrigationModule.*            guarda y publica el registro
lib/ppc-timer/
  src/core/OutputPolicy.h           qué salidas no se guardan ni se restauran encendidas (puro)
  src/core/TimerService.*           avisa quién cambió una salida (orden u horario)
lib/ppc-base/src/MqttClient.*       publish() dice si el mensaje salió
src/devices/riego-c3/               la válvula arranca cerrada; la actualización espera si está abierta
test/test_irrigation/               pruebas del núcleo
infra/openremote/poc/               setup_keycloak.py (sesión), provision_device.py (irrigation0Event)
infra/vps/compose.yml               sesión de 30 días, historial de 60 semanas
ppc-web-portal/src/
  lib/auth.ts, lib/session-core.ts, contexts/SessionContext.tsx, components/SessionGate.tsx
  components/ui/ConfirmDialog.tsx   confirmación (riego, válvula a mano, desvincular)
  lib/history-core.ts, lib/chart-scale.ts   cuentas del historial y de los gráficos (puros)
  lib/history.ts, hooks/useHistory.ts       lectura del historial de OpenRemote
  components/history/               las tiras, el cursor compartido, la lista de riegos
ppc-web-portal/test/                pruebas de los módulos puros (npm test)
ppc-web-portal/e2e/                 pruebas en navegador con Keycloak y nube simulados
web-vite-full/src/                  confirmación y origen del último riego
```

## Etapas

| # | Qué | Verificación |
|---|---|---|
| 1 | Portal: sesión que se recupera sola y confirmación antes de regar | `npm test`; `e2e/correr.mjs sesion confirmacion`; `next lint` y `next build` |
| 2 | Servidores: sesión de 30 días, historial de 60 semanas, atributo `irrigation0Event` | Probar en el stack local que reiniciar OpenRemote no reenvía órdenes; desplegar; releer el realm; publicar un evento de prueba (`seq 0`) y leerlo como usuario común; repetir en producción la prueba de sesión |
| 3 | Firmware 1.5.0: registro de riegos y válvula que arranca cerrada | `pio test -e native`; compilan todas las placas; tamaño; banco en el C3 de pruebas por USB (sin grabar la página): eventos por HTTP y por la nube, reinicio en medio de un riego, otra salida conmutada durante un pulso y reinicio, horario; publicar y actualizar el C3 de pruebas por Wi-Fi desde la 1.4.0 |
| 4 | Riego C3 por Wi-Fi | Antes: que no haya pulsos desde la 1.4.0 y que esté en reposo. Después: 1.5.0, en línea, riego en reposo, salidas apagadas |
| 5 | Portal: historial | `npm test`; `e2e/correr.mjs historial` (rangos, huecos, sin datos, celular, mouse y teclado), también contra la compilación de producción; desplegar; mirar en producción los gráficos de Riego C3 y los riegos del C3 de pruebas |
| 6 | Página de la placa, documentación y entrega | Servidor de desarrollo con una placa simulada; commits por capa y push |

## Cuidados

- **En «Riego C3» no se dispara ningún riego**: maneja la válvula real. Ahí sólo se verifica versión, conexión, riego en reposo y salidas apagadas.
- Grabar la página local borra el Wi-Fi, el alta y el registro de una placa: no se graba en ninguna.
- En el VPS no se borra nada ni se tocan las reglas de OpenRemote.
- El margen de flash del C3 es chico (1,31 MB): si la 1.5.0 sumaba más de 12 KB, se frenaba para revisar.

## Fuera de alcance

Pulsos programados y edición de horarios desde el portal · tope de tiempo para la válvula abierta a mano · riegos anteriores a la 1.5.0 · zoom y períodos de más de 30 días · canal 2, bomba, caudalímetro · más lugar de flash en el C3.
