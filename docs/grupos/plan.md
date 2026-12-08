# Plan: franja de VPD en el historial, y grupos e invitaciones

Aprobado el 7/12/2026. Lo que resultó está en [informe.md](informe.md).

## Contexto

Dos pedidos:

1. **Gráfico de VPD**: marcar el rango aceptable. Elegiste una sola franja de **0,4 a 1,6 kPa**, el mismo criterio con que la placa avisa peligro.
2. **Grupos e invitaciones**, según [spec.md](spec.md), con las cinco propuestas aceptadas: se llama «Grupo»; roles Dueño y Miembro; el link sirve sólo a la cuenta con el email invitado; correo por SMTP de un servicio transaccional, con «Copiar link» como respaldo; y se activa «Olvidé mi contraseña».

Alcance que elegiste: **todo en producción, por etapas**. Cada etapa se commitea, se pushea y se despliega cuando pasa sus pruebas en esta PC. No hay firmware nuevo ni se le manda ninguna orden a las placas.

## Qué se toca

| Pieza | Cambio |
|---|---|
| Portal (`ppc-web-portal`) | Franja de VPD; servidor de grupos e invitaciones; pantallas nuevas. Cuatro despliegues |
| PostgreSQL del VPS | Una base nueva, `ppc_portal`, con su usuario. Las de OpenRemote, Keycloak y hawkBit no se tocan |
| OpenRemote | Sin cambios de configuración. Se usan los vínculos placa–cuenta que ya existen |
| Keycloak | Etapa 4: correo del realm y «Olvidé mi contraseña» (`setup_keycloak.py`). Se pensó sin reinicio; la plantilla propia del correo pide uno, la primera vez |
| Firmware, página de la placa, broker, hawkBit | Sin cambios |

## Etapa 0 — Franja de VPD en el historial

- `ppc-web-portal/src/lib/vpd.ts` (nuevo, puro): `VPD_ACCEPTABLE = { from: 0.4, to: 1.6 }`, con la referencia a `lib/ppc-thm/src/core/VpdCalculator.cpp` (`classify`) y a `VPD_HIGH` de `provision_device.py`, que usan los mismos umbrales.
- `src/components/history/LineChart.tsx`: propiedad opcional `reference { from, to, label }`.
  - Franja de fondo, detrás de la serie: gris muy tenue (tinta al 6 %), con los dos límites en línea de puntos y su valor al borde derecho. Color neutro a propósito: el color queda para la serie.
  - El eje **siempre incluye la franja** (se extiende el mínimo y el máximo antes de `niceAxis`), así se ve dónde cae la curva aunque no se salga.
  - Debajo, una línea de leyenda: «Rango aceptable: de 0,4 a 1,6 kPa». Se llama «rango» y no «franja» porque la nota del historial ya le dice «franja clara» a la que va de la mínima a la máxima.
- `src/components/history/HistoryView.tsx`: se la pasa a la tira de VPD.
- Pruebas: caso nuevo en `test/chart-scale.test.mjs` (el eje contiene la franja); `test/vpd.test.mjs` comprueba que los límites sean los del firmware y los de la regla de la nube; en `e2e/historial.mjs`, la franja está y sus bordes caen en 0,4 y 1,6, en celular y en escritorio; captura para mirarla.
- Despliegue del portal y verificación en producción con el usuario de `.secrets` (gráfico de Riego C3).

## Etapa 1 — Base de datos, grupos y migración (sin nada visible)

**Infra**
- `infra/vps/portal-db.sql` (nuevo, como `infra/hawkbit/db.sql`): usuario y base `ppc_portal`. `infra/vps/server.sh` lo aplica en `up`; `compose.yml` le da `DATABASE_URL` al portal; `deploy.sh` y `.env.example` suman `PORTAL_DB_PASSWORD` (se genera si falta).
- Dependencia nueva: `pg`. Se agrega con `npx pnpm@10.11.0` (la imagen compila con `pnpm-lock.yaml`), nunca con el pnpm global.

**Servidor del portal** (`ppc-web-portal/src/lib/server/`, con imports relativos para poder probarlo con `node --test`)
- `db.ts`: conexión (3 como máximo) y esquema aplicado al arrancar, con candado para que no corra dos veces. Tablas `groups`, `group_members`, `group_boards`, `invitations` (spec §6).
- `groups/rules.ts` (puro): quién puede qué, «siempre queda un dueño», límites, limpieza de nombres.
- `groups/repo.ts` y `groups/service.ts`: crear, renombrar, eliminar, sumar/mover/sacar placa, personas, roles, salir.
- `groups/sync.ts`: lo que debería haber en OpenRemote (cada persona vinculada a las placas de sus grupos) contra lo que hay, y la corrección. Reusa `openremoteLinker.ts` (`linkAsset`, `unlinkAsset`, `assetOwners`), al que se le suma listar los vínculos de una cuenta.
- `auth.ts`: `requireUser` devuelve también email y nombre de la cuenta.
- Rutas: `src/app/api/groups/…` (spec §6) y `api/devices/link/route.ts`, que pasa a vincular y desvincular **en un grupo** (crea el primero si hace falta; 409 si la placa está en un grupo ajeno; desvincular sólo dueños).

**Migración**: al arrancar con la base vacía, el portal importa los vínculos que hay en OpenRemote: un grupo por cuenta con placas, esa cuenta como dueña. El nombre «Placas de {nombre}» se completa cuando la persona entra. Si una placa está vinculada a más de una cuenta, no importa nada y lo informa.

**Seguro**: en esta etapa la corrección de vínculos **sólo informa** (`GROUPS_SYNC=report`). Pasa a corregir recién cuando en producción da cero diferencias.

**Pruebas**
- `npm test`: reglas puras y la comparación de vínculos.
- Servicio contra un PostgreSQL desechable en Docker, con OpenRemote simulado (`npm run test:db`): restricciones, último dueño, migración repetida.
- Stack local real (OpenRemote y Keycloak de esta PC): importación, vincular y desvincular una placa de prueba, vínculos correctos en OpenRemote.

**Despliegue y verificación**: los registros del portal muestran las cuentas importadas y cero diferencias; con el usuario de `.secrets` se ven las mismas placas y el historial; vincular y desvincular se prueba **sólo con la C3 de pruebas** (su código se lee sin mostrarlo).

## Etapa 2 — Pantalla del grupo e invitaciones con «Copiar link»

**Servidor**
- `groups/invitations.ts`: token de 32 bytes, se guarda sólo el SHA-256; vence a los 7 días; un uso; atada al email; anular; reenviar (link nuevo); reemplazo de duplicadas; límites en la base (20 pendientes por grupo, 10 por hora por persona, grupo con al menos una placa).
- Aceptar corre en una transacción con bloqueo de la fila: dos intentos a la vez dejan una sola persona unida. Compara el email de la cuenta con el invitado.
- Rutas `api/groups/[id]/invitations…`, `api/invitations/lookup` y `api/invitations/accept`.
- `mailer.ts`: sin SMTP configurado, la invitación se crea igual y la pantalla ofrece el link.
- La corrección de vínculos pasa a `GROUPS_SYNC=apply`: al quitar a alguien, OpenRemote le niega las placas.

**Portal**
- `src/contexts/GroupContext.tsx`: mis grupos y mi rol. Si esa consulta falla, «Mis placas» sigue mostrando las placas, sin agrupar.
- `src/components/DeviceManager.tsx`: placas por grupo (sin encabezado mientras hay un solo grupo y una sola persona) e **Invitar**.
- `src/components/groups/` (nuevo): panel del grupo en `/devices?grupo=<id>` con personas, invitaciones pendientes, placas, salir y eliminar. Reusa `ui/ConfirmDialog.tsx`. `LinkDialog.tsx` pregunta el grupo si la persona es dueña de varios.
- `src/app/invitacion/page.tsx`: lee el token del `#`, lo guarda en la pestaña durante el paso por Keycloak y muestra cada estado (spec §4). `SessionContext.login` suma `loginHint`; el registro sigue usando `prompt: 'create'` (probado en el Keycloak local 26.7.5: la pantalla llega con el email cargado).

**Pruebas**
- `npm test` y `npm run test:db`: estados de la invitación, vencida, anulada, usada dos veces, dos aceptaciones a la vez, otro email, límites.
- Navegador, suite nueva `e2e/grupos.mjs` contra las rutas reales del servidor: un Keycloak y un OpenRemote simulados como servidores locales (`e2e/lib/servidores.mjs`, tokens firmados de verdad con `jose`) y PostgreSQL desechable. Dos navegadores: la dueña invita y copia el link; la invitada se registra, se une y ve las placas; la dueña la quita y dejan de verse; último dueño; salir; celular y escritorio.
- Stack local real: el recorrido completo con registro en Keycloak y vínculos en OpenRemote; con la cuenta quitada, la API de OpenRemote niega la placa.
- Revisión de seguridad del código nuevo (`/security-review`) antes de desplegar.

**Despliegue y verificación en producción**: creo una **segunda cuenta de prueba** (email sin casilla; su clave queda en `.secrets`), la invito al grupo de la C3 de pruebas con «Copiar link», se une, ve la placa, la quito y compruebo que OpenRemote le niega el acceso. Las invitaciones de prueba quedan anuladas.

## Etapa 3 — Envío por correo

- `mailer.ts` con `nodemailer` por SMTP (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM`); plantilla de la invitación en texto y HTML (spec §4); si el envío falla, la invitación queda y se ofrece el link.
- Local: un servidor de correo de prueba en Docker (Mailpit) para ver el correo y seguir su link. En el navegador es una suite aparte, `correo`, porque necesita el portal con el correo encendido; `grupos` sigue probando el portal sin correo.
- **Necesita de vos** la cuenta del servicio de correo y los registros DNS (ver abajo). Hasta entonces producción invita con «Copiar link».
- Verificación en producción: te invito a un email tuyo y me decís si llegó a la bandeja o a spam.
- De la revisión de seguridad de la etapa 2: la plantilla HTML escapa el nombre del grupo y el de quien invita; el nombre y el email de quien invita los declara su cuenta, así que el correo no los presenta como verificados; y el envío lleva un tope total por hora, además de los topes por persona y por grupo.

## Etapa 4 — «Olvidé mi contraseña»

- `infra/openremote/poc/setup_keycloak.py`: con los mismos `SMTP_*` y `MAIL_FROM` del portal le pone el correo al realm (`smtpServer`) y activa `resetPasswordAllowed`; sin esos datos deja la recuperación desactivada.
- Lo que apareció al probarlo, y cómo quedó:
  - **El link vencía a los 5 minutos** (lo que trae Keycloak). Ahora sirve 30.
  - **Cambiar la clave no cerraba las sesiones abiertas.** Keycloak 26.7.5 las cierra sólo si el formulario de clave nueva lo pide, y el del tema de OpenRemote no lo pide. Se resolvió sin tocar el tema: el flujo de recuperación del realm es una copia del de Keycloak con un paso más al final, el limitador de sesiones con tope 1 y «cerrar las más viejas». Corre cuando alguien sigue el link del correo, no cuando se lo pide.
  - **El correo salía en inglés y con pie de OpenRemote.** Ahora es una plantilla propia en `infra/openremote/deployment/keycloak/themes/openremote/email`. Lleva el nombre del tema de OpenRemote a propósito: el manager le vuelve a poner ese tema de correo al realm cada vez que se lo edita desde su consola, y Keycloak prefiere el de la carpeta al empaquetado. Keycloak mira esa carpeta al arrancar, así que hace falta reiniciarlo una vez.
  - **`OR_EMAIL_*` en los compose no hizo falta.** El manager de OpenRemote 1.34 sólo completa el correo de un realm que no lo tiene; al editar el realm desde su consola o al reiniciar conserva el correo, su clave, la recuperación, la duración del link y el flujo (comprobado en el stack local).
- Local, con Mailpit en la red del stack: pedir el cambio en la pantalla real de Keycloak, seguir el link del correo, entrar con la clave nueva; la clave vieja deja de servir, la sesión que estaba abierta se cierra, el link no sirve dos veces, un email sin cuenta recibe la misma respuesta y ningún correo; editar el realm desde el manager y reiniciarlo no borran nada. 30 de 30.
- Producción: necesita los datos SMTP. Después de cargarlos: `deploy.sh` e `infra/vps/admin.sh python3 infra/openremote/poc/setup_keycloak.py` (el reinicio de Keycloak para las plantillas ya se hizo el 8/12). La prueba real la hacés vos con tu cuenta (no se cambia nada hasta que seguís el link).
- **Propuesta de la revisión de seguridad de la etapa 2, aprobada el 8/12 y hecha:** con correo, Keycloak verifica los emails (`setup_keycloak.py` activa `verifyEmail`, link de 24 horas, plantilla propia) y el portal exige el email verificado para unirse a un grupo; con eso se invita como Miembro o como Dueño. Sin correo, todo sigue como antes. (Seguir el link de recuperación no marca el email como verificado en esta versión de Keycloak.) El mismo día: clave propia para el superusuario de PostgreSQL y reinicio de Keycloak. Ver el final de [informe.md](informe.md).

## Etapa 5 — Cierre

- Este plan (al empezar) e `informe.md`; el spec con las decisiones tomadas; `infra/vps/README.md` (base nueva, correo); notas de memoria.

## Lo que necesito de vos

| Para | Qué |
|---|---|
| Etapa 3 | Elegir el servicio de correo, abrir la cuenta y cargar en `infra/vps/.env` host, puerto, usuario y clave SMTP (no los muestro) |
| Etapa 3 | Cargar en Cloudflare los registros DNS que pida el servicio (SPF, DKIM, DMARC) para `cc-lab.space` |
| Etapas 3 y 4 | Dos pruebas con tu casilla: recibir una invitación y probar «Olvidé mi contraseña» |

Las etapas 0, 1 y 2 no dependen de eso.

## Cuidados

- En producción sólo se **crea** la base `ppc_portal`. No se borra ni se modifica nada de OpenRemote, Keycloak ni hawkBit.
- La corrección de vínculos no borra nada hasta dar cero diferencias en producción.
- No se desvincula ni se mueve Riego C3 en ninguna prueba; no se dispara ningún riego.
- Cada despliegue recrea sólo el portal. `deploy.sh` puede reiniciar el broker si cambió la imagen base (las placas se reconectan solas).
- Antes de la etapa 2 confirmo que el Keycloak del VPS es la misma versión que el local.
- Claves de correo y `.secrets`: nunca se muestran.

## Verificación de punta a punta

Los once puntos de «Cómo se comprueba» del spec (§11), cada uno cubierto por una prueba automática (unitaria, de servicio o de navegador) y los de acceso real repetidos en producción con la segunda cuenta de prueba. Más: `next lint`, `next build`, y las suites que ya existen (`sesion`, `confirmacion`, `historial`) sin cambios de resultado.

## Fuera de alcance

Rol «sólo ver» y permisos por placa · rango de VPD por etapa del cultivo · avisos por correo que no sean la invitación · registro sólo por invitación · respaldo automático de la base (sigue pendiente, figura en `infra/vps/README.md`).
