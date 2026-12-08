# ppc-web-portal

Portal de los clientes PPC (Next.js). Cada cliente entra con su cuenta, ve
sus placas, las controla y vincula placas nuevas con el código que muestra
cada una.

Las placas, sus datos y las cuentas viven en OpenRemote (`infra/openremote/`).
Lo único propio del portal son los **grupos**: quiénes comparten qué placas
([docs/grupos/spec.md](../docs/grupos/spec.md)). Están en una base chica
(`ppc_portal`) dentro del mismo PostgreSQL.

| Qué | Cómo |
|---|---|
| Login | Keycloak de OpenRemote, realm `ppc`, cliente público `ppc-portal` (OIDC con PKCE, `oidc-client-ts`) |
| Placas y control | API de OpenRemote con el token del propio usuario (`src/lib/openremote.ts`, `src/contexts/DeviceContext.tsx`). OpenRemote sólo le devuelve a un cliente las placas vinculadas a él |
| Vincular / desvincular | `POST`/`DELETE /api/devices/link` (servidor del portal). Verifica el token del usuario, suma la placa a un grupo del que es dueño (o la saca) y opera en OpenRemote con el usuario de servicio `ppc-linker`, que no puede controlar placas. Intentos fallidos cada 10 minutos: hasta 5 por cuenta, 30 por dirección de red y 300 entre todos |
| Grupos | `/api/groups…` (servidor del portal, `src/lib/server/groups/`). Cada persona de un grupo queda vinculada en OpenRemote a todas las placas del grupo: el portal compara lo que debería haber con lo que hay y lo corrige (`GROUPS_SYNC`). Quitar a alguien o mudar una placa deja el corte anotado en la base hasta que OpenRemote lo cumplió. En pantalla: `/devices?grupo=<id>` (`src/components/groups/GroupPanel.tsx`, `src/contexts/GroupContext.tsx`) |
| Invitaciones | `/api/groups/{id}/invitations…` (dueños) y `/api/invitations/lookup` · `accept`. El link es `/invitacion#<token>`: el token son 32 bytes al azar, va después del `#` para que no llegue a ningún registro, y en la base queda sólo su SHA-256. Sirve una vez, por 7 días, y sólo a la cuenta que tiene el email invitado; el link es personal. Con correo, Keycloak verifica los emails, unirse exige `email_verified` en el token y se invita como miembro o como dueño; sin correo, sólo como miembro (`invitableRoles` en `rules.ts`). El link queda guardado en el navegador (hasta 24 horas, o hasta usarlo o salir de la cuenta) para seguir después del ingreso o de la verificación, aunque sea en otra pestaña. Topes: 20 en pie por grupo, 10 por hora por persona y 30 por hora por grupo. Quien invita ve el link una sola vez, al crearlo, para copiarlo y mandarlo |
| Correo | `src/lib/server/mail/`. Con `SMTP_HOST` cargado, el portal además le manda el link por correo a la persona invitada (SMTP con `nodemailer`); «Reenviar» manda otro correo con un link nuevo. Sin `SMTP_HOST` no manda nada y todo lo demás anda igual. Si el envío falla o tarda más de 15 segundos, la invitación queda y la pantalla lo avisa para que se mande el link a mano. El correo va en texto y en HTML, sin imágenes ni adjuntos, y su único link es el de la invitación; «responder» le escribe a quien invitó. Tope entre todos: `MAIL_MAX_PER_HOUR` (120) |

## Puesta en marcha local

Requiere el stack de `infra/openremote/` levantado y configurado:

```bash
python3 ../infra/openremote/poc/setup_keycloak.py     # cliente ppc-portal y usuario ppc-linker
../infra/openremote/poc/export_local_cert.sh          # certificado de https://localhost
cp .env.example .env.local                            # y completar OR_LINKER_CLIENT_SECRET
npm run db:local                                      # base de los grupos; dice qué DATABASE_URL poner
pnpm install
pnpm dev:local                                        # http://localhost:3001
```

`dev:local` y `start:local` hacen que el servidor del portal confíe en el
certificado autofirmado de `https://localhost` sin desactivar la verificación
TLS. En el navegador, abrí https://localhost una vez y aceptá el certificado.
En el VPS se usan `pnpm dev` / `pnpm start`, porque el certificado es público.

El origen del portal tiene que estar en `OR_WEBSERVER_ALLOWED_ORIGINS` y en
`PORTAL_URLS` (`infra/openremote/.env`).

Para ver los correos de las invitaciones sin mandarle nada a nadie, un
servidor de correo de prueba (Mailpit) y las variables `SMTP_*` que están
comentadas en `.env.example`:

```bash
docker run -d --rm --name ppc-mailpit -p 127.0.0.1:1025:1025 -p 127.0.0.1:8025:8025 axllent/mailpit
# los correos se leen en http://localhost:8025
```

| Variable | Para qué |
|---|---|
| `SMTP_HOST`, `SMTP_PORT` | El servidor de correo. Sin `SMTP_HOST`, el portal no manda correo |
| `SMTP_SECURITY` | `starttls` (lo normal, puerto 587), `tls` (puerto 465) o `none` (sólo sin usuario: el servidor de prueba) |
| `SMTP_USER`, `SMTP_PASSWORD` | La cuenta del servicio de correo |
| `MAIL_FROM` | Remitente: `PPC <invitaciones@dominio>`. El dominio tiene que estar autorizado en el servicio |
| `PORTAL_URL` | La dirección pública del portal: con ella se arman los links de los correos |
| `MAIL_MAX_PER_HOUR` | Tope de correos por hora entre todos (120) |

Si falta algo o está mal escrito, el portal lo dice al arrancar (`[correo] …`)
y sigue sin mandar correo.

## Sesión

La lleva `src/contexts/SessionContext.tsx` sobre `oidc-client-ts`. Quien habla
con la nube pide el token con `getToken()`: si le queda poca vida se renueva
antes de entregarlo. Si la renovación falla por la red se reintenta sola; sólo
cuando Keycloak dice que la sesión terminó, `src/components/SessionGate.tsx`
lleva al ingreso y vuelve a la misma pantalla (`/devices?placa=<id>`). Las
reglas puras están en `src/lib/session-core.ts`.

## Pruebas

```bash
npm test                                              # reglas puras (node --test)
npm run test:db                                       # grupos e invitaciones contra un PostgreSQL de verdad
PLAYWRIGHT=/ruta/a/node_modules/playwright node e2e/correr.mjs   # en el navegador
```

`test:db` levanta en Docker un PostgreSQL desechable (la misma imagen que
producción), le crea la base con `infra/vps/portal-db.sql` y prueba el
servicio de grupos contra él, con un OpenRemote simulado. Lo borra al terminar.
Para las pruebas del correo (`correo.test.mjs`) levanta además un Mailpit: el
portal le manda por SMTP de verdad y la prueba lee lo que llegó. Se puede
correr una parte: `npm run test:db -- correo`.

Las de navegador (`e2e/`) levantan el portal contra un Keycloak y una nube
simulados: no tocan ningún servidor de verdad. Playwright no es dependencia
del portal; se le pasa la ruta de cualquier instalación. Se puede correr una
sola: `node e2e/correr.mjs sesion`.
Con `COMPILADO=1` corren contra la
compilación de producción en vez de `next dev` (cómo hacerla está al principio
de `e2e/correr.mjs`).

- `sesion`, `confirmacion` e `historial` contestan desde el propio navegador
  (`e2e/lib/mundo.mjs`).
- `grupos` pasa por las rutas reales del servidor del portal. Para eso levanta
  un Keycloak y un OpenRemote simulados que atienden por HTTP en el puerto 4455
  (`e2e/lib/servidores.mjs`; firman tokens de verdad, que el portal verifica
  igual que a los de Keycloak) y otro PostgreSQL desechable. Varios
  navegadores a la vez hacen de dueña, invitada y tercera persona.
- `correo` es lo mismo con el correo encendido, así que corre después de las
  demás y con su propio portal: la dueña invita, la prueba lee el correo en un
  Mailpit, lo abre como lo vería quien lo recibe (deja capturas en
  `e2e/salida/correo-mensaje-*.png`) y sigue su botón hasta unirse al grupo.
