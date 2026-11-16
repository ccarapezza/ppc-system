# ppc-web-portal

Portal de los clientes PPC (Next.js). Cada cliente entra con su cuenta, ve
sus placas, las controla y vincula placas nuevas con el código que muestra
cada una.

No tiene base de datos ni backend propio: todo vive en OpenRemote
(`infra/openremote/`).

| Qué | Cómo |
|---|---|
| Login | Keycloak de OpenRemote, realm `ppc`, cliente público `ppc-portal` (OIDC con PKCE, `oidc-client-ts` + `react-oidc-context`) |
| Placas y control | API de OpenRemote con el token del propio usuario (`src/lib/openremote.ts`, `src/contexts/DeviceContext.tsx`). OpenRemote sólo le devuelve a un cliente las placas vinculadas a él |
| Vincular / desvincular | `POST`/`DELETE /api/devices/link` (servidor del portal). Verifica el token del usuario y opera en OpenRemote con el usuario de servicio `ppc-linker`, que no puede controlar placas. Máximo 5 intentos fallidos cada 10 minutos |

## Puesta en marcha local

Requiere el stack de `infra/openremote/` levantado y configurado:

```bash
python3 ../infra/openremote/poc/setup_keycloak.py     # cliente ppc-portal y usuario ppc-linker
../infra/openremote/poc/export_local_cert.sh          # certificado de https://localhost
cp .env.example .env.local                            # y completar OR_LINKER_CLIENT_SECRET
pnpm install
pnpm dev:local                                        # http://localhost:3001
```

`dev:local` y `start:local` hacen que el servidor del portal confíe en el
certificado autofirmado de `https://localhost` sin desactivar la verificación
TLS. En el navegador, abrí https://localhost una vez y aceptá el certificado.
En el VPS se usan `pnpm dev` / `pnpm start`, porque el certificado es público.

El origen del portal tiene que estar en `OR_WEBSERVER_ALLOWED_ORIGINS` y en
`PORTAL_URLS` (`infra/openremote/.env`).
