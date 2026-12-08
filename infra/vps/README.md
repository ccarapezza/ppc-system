# PPC en el VPS

Todo el sistema en un solo `docker compose` (proyecto `ppc`, red propia):
OpenRemote, hawkBit, el broker de las placas, el portal y el túnel de
Cloudflare. Pensado para un VPS que ya tiene otros servicios: no toca los
puertos 80/443, cada contenedor tiene límite de memoria y los logs rotan.

| Hacia internet | Qué | Cómo |
|---|---|---|
| `app.cc-lab.space` | portal | túnel de Cloudflare (sin puertos abiertos) |
| `iot.cc-lab.space` | OpenRemote + login (Keycloak en `/auth`) | túnel de Cloudflare |
| `mqtt.cc-lab.space:8883` | MQTT con TLS de las placas | DNS-only, directo al VPS |
| `ota.cc-lab.space:8443` | actualizaciones de las placas (DDI) | DNS-only, directo al VPS |

`mqtt.` y `ota.` no pueden pasar por Cloudflare: el ESP8266 necesita fragmentos
TLS chicos (MFLN), que Cloudflare no negocia. Las placas validan el servidor con
su propia CA, no con la de Cloudflare.

Sólo en `127.0.0.1` del VPS, para usar por túnel SSH (`admin.sh`): la API de
gestión y la consola de hawkBit, el MQTT sin cifrar y el proxy de OpenRemote.

RAM: unos 2,2 GB en uso al arrancar (medido); los límites suman 5,7 GB. La consola de hawkBit
(700 MB) se levanta sólo cuando hace falta.

## Qué queda dónde

| Dónde | Qué |
|---|---|
| esta PC, `~/.ppc-ota-keys/` | CA de las placas y claves de firma. **No salen de la PC.** |
| esta PC, `infra/vps/.env` | contraseñas y direcciones del VPS (fuera de git, 600) |
| esta PC, `infra/vps/certs/` | certificado de `mqtt.`/`ota.`, firmado por la CA |
| VPS, `/opt/ppc/src/` | el código (lo sube `deploy.sh`; se reemplaza en cada deploy) |
| VPS, `/opt/ppc/{.env,certs,cloudflared}` | copia de los secretos (600) |
| VPS, `/opt/ppc/data/devices.json` | hash de la credencial de cada placa |
| VPS, volúmenes `ppc_*` | base de datos (OpenRemote, Keycloak, hawkBit y `ppc_portal`, la de los grupos del portal), firmwares |

Respaldar offline `infra/vps/.env` junto con `~/.ppc-ota-keys`.

## Primera instalación

```bash
infra/vps/deploy.sh            # crea infra/vps/.env: completar TUNNEL_ID
infra/vps/deploy.sh            # sube y levanta todo (la 1.ª vez tarda: compila y baja imágenes)

# Realm ppc, clientes y usuarios de servicio (guarda los secrets en infra/vps/.env)
infra/vps/admin.sh python3 infra/openremote/poc/setup_keycloak.py
infra/vps/deploy.sh            # el portal toma el secret de ppc-linker
infra/vps/admin.sh python3 infra/hawkbit/ota.py init
```

Después:

1. DNS (Cloudflare, **DNS-only**): `mqtt.` y `ota.` como registros A a la IP del VPS.
2. Túnel: `COMPOSE_PROFILES=tunel` en `infra/vps/.env` y `deploy.sh`. El mismo
   túnel no tiene que estar corriendo en otra máquina, o Cloudflare reparte
   las visitas entre las dos.
3. Firmware: `infra/vps/admin.sh python3 infra/hawkbit/ota.py release ppc-sim`.
4. Placas (por USB, en esta PC):
   `infra/vps/admin.sh infra/factory/board.py register --port /dev/ttyUSB0 --type board`.
   La primera crea en OpenRemote el agente MQTT que lee el broker.

## Día a día

```bash
infra/vps/deploy.sh                                   # subir cambios (lo que está en git)
ssh cc-lab-contabo /opt/ppc/src/infra/vps/server.sh ps     # estado
ssh cc-lab-contabo /opt/ppc/src/infra/vps/server.sh logs broker
infra/vps/admin.sh python3 infra/hawkbit/ota.py status
infra/vps/admin.sh infra/factory/board.py disable AABBCCDDEEFF
infra/vps/admin.sh             # sólo el túnel: consola hawkBit (server.sh consola)
                               # en 127.0.0.1:18088, MQTT Explorer en 127.0.0.1:11883
```

**Grupos del portal:** la base `ppc_portal` la crea `server.sh up` (`portal-db.sql`) y las tablas, el
portal al arrancar. En sus registros (`server.sh logs portal`) dice, cada vez que arranca, cuántos
grupos y placas hay y si los vínculos de OpenRemote coinciden con los grupos. `GROUPS_SYNC` en el
`.env`: `apply` (lo que vale si no se pone nada) agrega los vínculos que faltan y borra los que sobran;
`report` los que sobran sólo los informa. En los dos modos, a quien se quita de un grupo se le corta el
acceso: el corte queda anotado en la base y se cumple aunque OpenRemote no responda en ese momento.

**Invitaciones:** quien invita ve el link una sola vez, al crearlo, y lo puede copiar para mandarlo en
un mensaje privado. Sin correo, los emails de las cuentas no se verifican (quien tenga el link podría
entrar en lugar de la persona invitada) y se invita sólo como Miembro; con correo, unirse exige el
email verificado y se invita como Miembro o como Dueño. En la base queda la huella de cada link, no el link: no se puede
recuperar, sólo emitir otro. Las invitaciones viejas se borran solas (las anuladas a la semana; las
demás, a los dos meses de vencer).

**Correo de las invitaciones (opcional):** con los datos SMTP de un servicio de correo en
`infra/vps/.env` (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` y `MAIL_FROM`) y un
`deploy.sh`, el portal además le manda el link por correo a cada persona invitada. Los valores con
espacios o símbolos van entre comillas, como muestra `.env.example`: `MAIL_FROM="PPC <invitaciones@cc-lab.space>"`. Sirve cualquier
servicio de correo transaccional que entregue por SMTP. Antes hay que dar de alta el dominio del
remitente en ese servicio y cargar en Cloudflare los registros DNS que pida (SPF y DKIM, y conviene
DMARC): sin ellos los correos no salen o van a spam. Si el dominio ya tiene un registro SPF, el del
servicio se suma a ese mismo registro; no puede haber dos. Al arrancar, el portal dice en sus
registros (`server.sh logs portal`, líneas `[correo]`) si manda correo y por dónde, o qué dato falta;
la clave no aparece. Si un envío falla, la invitación queda y la pantalla le avisa a quien invita
para que mande el link a mano. `MAIL_MAX_PER_HOUR` (120) es el tope de correos por hora entre todos.

**Correo de Keycloak: verificación de email y «Olvidé mi contraseña» (opcional):** usan los mismos
datos SMTP. Con ellos en `infra/vps/.env`, y después de `deploy.sh`:

```bash
infra/vps/admin.sh python3 infra/openremote/poc/setup_keycloak.py
```

El script le pone al realm ese servicio de correo, activa la verificación de email y «¿Has olvidado
tu contraseña?» en la pantalla de ingreso; sin `SMTP_HOST` deja las dos desactivadas.

- Verificación: al registrarse, Keycloak pide nombre y email, manda un correo para confirmarlo y
  recién al seguir el link pide la contraseña. Las cuentas de antes lo confirman en su próximo
  ingreso. El link sirve 24 horas. El portal exige el email verificado para unirse a un grupo.
- Recuperación: el link sirve 30 minutos y una sola vez, y al seguirlo se cierran las demás sesiones
  de la cuenta: quien hubiera entrado con la clave vieja queda afuera.
- La clave SMTP queda guardada también en la base de Keycloak.

Los correos salen de `infra/openremote/deployment/keycloak/themes/openremote/email`, que reemplaza a
los de OpenRemote (en inglés y con su pie). Keycloak lee esa carpeta al arrancar: después de cambiar
una plantilla o un texto hay que reiniciarlo (`ssh cc-lab-contabo /opt/ppc/src/infra/vps/server.sh
restart keycloak`). Es un minuto en que nadie puede ingresar; las sesiones abiertas y las placas no
se enteran.

**Superusuario del PostgreSQL:** la imagen de OpenRemote lo crea con una clave de fábrica. `server.sh
up` le pone la de `PG_SUPERUSER_PASSWORD` (`pg-superuser.sql`) antes de levantar Keycloak y
OpenRemote, que entran con ella; `deploy.sh` la genera si el `.env` no la tiene. Los scripts entran
por el socket del contenedor, que no pide clave.

**Certificado de las placas:** vale 397 días. `deploy.sh` lo renueva solo si
faltan menos de 30. Después: `server.sh certs` (el broker lo toma solo).

## Pendiente

- Backups de la base y de los firmwares (pg_dump a R2). Incluye `ppc_portal`: si se pierde, el portal rearma un grupo por cuenta con las placas vinculadas en OpenRemote, pero no quién compartía con quién.
- Verificación de email al registrarse: se activa con el correo (ver arriba). Hasta entonces, el link de una invitación hay que mandarlo por un medio privado (ver `docs/grupos/spec.md`, «Límites conocidos»).
- Cloudflare Access delante de la consola de OpenRemote para el realm master.
