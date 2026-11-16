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
pnpm start              # broker en el puerto 1883 (MQTT_PORT)
pnpm test               # tests de la ACL (levanta otro broker en el 18883)
```

## Tópicos y ACL

Cada placa usa `devices/<MAC>/<acción>`:

| Acción | Quién publica | Contenido |
|---|---|---|
| `presence` | placa (retenido, también como LWT) | `{device_id, device_name, device_type, status: online/offline}` |
| `info` | placa (periódico y tras cada orden) | lecturas, salidas, diagnóstico |
| `link_code` | placa (retenido, rota cada 5 min) | `{code, previous}` |
| `control_response` | placa | resultado de una orden |
| `control` | OpenRemote | `{type: "digital_output", output_id, state}` |
| `request_info` | OpenRemote | pide un `info` |

- Una placa entra con clientId `PPC-<MAC>` y sin credenciales. Sólo puede
  publicar `presence`, `info`, `control_response` y `link_code` de su propia
  MAC, y suscribirse dentro de `devices/<MAC>/`.
- Un cliente con `MQTT_ADMIN_USER` / `MQTT_ADMIN_PASSWORD` tiene acceso total
  (el MQTT Agent de OpenRemote, o MQTT Explorer para depurar).
- Cualquier otro cliente se rechaza.

Limitación conocida: la placa no se autentica, así que quien conozca una MAC
puede hacerse pasar por ella. Lo resuelven las credenciales por placa.
