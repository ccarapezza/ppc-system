# ppc-backend: broker MQTT de las placas

Broker MQTT ([Aedes](https://github.com/moscajs/aedes)) al que se conectan las
placas PPC. Es lo único que queda del backend original: los usuarios, la
vinculación de placas y los datos (histórico, reglas, alarmas) viven en
OpenRemote (`infra/openremote/`), que lee las placas con su MQTT Agent
conectado a este broker. El portal (`ppc-web-portal/`) habla con OpenRemote.

En la Fase 2 las placas se conectan directo al broker de OpenRemote y este
servicio deja de ser necesario.

## Uso

```bash
cp .env.example .env    # y completar MQTT_ADMIN_USER / MQTT_ADMIN_PASSWORD
pnpm install
pnpm start
pnpm test               # tests (levanta otro broker en puertos aparte)
```

| Entrada | Para quién | Dónde escucha |
|---|---|---|
| TLS (`MQTT_TLS_PORT`, 8883) | sólo placas, cada una con su credencial | toda la red: es lo único que sale |
| sin cifrar (`MQTT_PORT`, 1883) | sólo administración: MQTT Agent de OpenRemote, MQTT Explorer | `MQTT_BIND`, por defecto 127.0.0.1 |

El certificado es el de `infra/hawkbit/certs/` (lo emite `setup.sh`, firmado por
la autoridad que traen las placas). Si se renueva, el broker lo toma solo.

## Credenciales de las placas

Cada placa entra con clientId `PPC-<MAC>`, usuario `<MAC>` y una clave
aleatoria de 256 bits que existe sólo en ella. Acá queda el hash, en
`devices.json` (fuera de git):

```json
{ "AABBCCDDEEFF": { "hash": "<sha256 de la clave>", "since": "2026-11-22" } }
```

Lo escribe `infra/factory/board.py` al dar de alta la placa. El broker lo
relee solo: una credencial cambiada o dada de baja (`board.py disable`) corta
la conexión que la usaba en segundos. Un archivo roto no desconecta a nadie.

## Tópicos y permisos

Cada placa usa `devices/<MAC>/<acción>`:

| Acción | Quién publica | Contenido |
|---|---|---|
| `presence` | placa (retenido, también como LWT) | `{device_id, device_name, device_type, status: online/offline}` |
| `info` | placa (periódico y tras cada orden) | lecturas, salidas, diagnóstico y versión de firmware |
| `link_code` | placa (retenido, rota cada 5 min) | `{code, previous}` |
| `control_response` | placa | resultado de una orden |
| `control` | OpenRemote | `{type: "digital_output", output_id, state}` |
| `request_info` | OpenRemote | pide un `info` |

Una placa sólo puede publicar `presence`, `info`, `control_response` y
`link_code` de su propia MAC, y suscribirse dentro de `devices/<MAC>/`.
