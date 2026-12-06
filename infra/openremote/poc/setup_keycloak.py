#!/usr/bin/env python3
"""Deja OpenRemote/Keycloak listo para PPC (idempotente: se puede repetir).

Realm ppc:
  - lo crea si falta (por la API de OpenRemote, que arma sus clientes y roles);
  - registro abierto con el email como usuario; sin verificación ni
    recuperación de contraseña mientras no haya SMTP;
  - roles de un usuario nuevo: restricted_user + read:assets +
    write:attributes + read:insights (sólo ve y maneja sus placas);
  - idioma: español por defecto, inglés como alternativa;
  - protección contra fuerza bruta (también en master);
  - cliente "ppc-portal": cliente OIDC público (Authorization Code + PKCE)
    para el portal Next.js. Sus tokens llevan los roles del cliente
    "openremote", así que sirven directamente contra la API de OpenRemote;
  - usuarios de servicio (client_credentials), con sus secrets en el .env:
      ppc-provisioner  alta de placas (provision_device.py, board.py):
                       read + write              -> OR_PPC_CLIENT_SECRET
      ppc-linker       vinculación por código desde el portal:
                       read:assets + write:assets -> OR_LINKER_CLIENT_SECRET

Uso:
  python3 setup_keycloak.py                                # local
  infra/vps/admin.sh python3 infra/openremote/poc/setup_keycloak.py   # VPS

Lee de infra/openremote/.env (o del archivo de PPC_ENV):
  OR_ADMIN_PASSWORD   clave del admin (se usa admin-cli del realm master)
  PORTAL_URLS         orígenes del portal separados por coma
                      (p. ej. http://localhost:3001,https://app.cc-lab.space)
Variables opcionales: OR_URL (por defecto https://localhost).
"""
import contextlib
import json
import os
import ssl
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
REALM = "ppc"
PORTAL_CLIENT = "ppc-portal"
# Cuánto dura la sesión de un usuario sin volver a ingresar (30 días)
SESSION_SECONDS = 30 * 24 * 3600
# Vida del token de acceso del portal
PORTAL_TOKEN_SECONDS = 300
SERVICE_CLIENTS = {
    # cliente: (nombre, roles del cliente "openremote", variable del secret)
    "ppc-provisioner": ("PPC: alta de placas", {"read", "write"}, "OR_PPC_CLIENT"),
    "ppc-linker": ("Portal PPC: vinculación de placas", {"read:assets", "write:assets"}, "OR_LINKER_CLIENT"),
}
DEFAULT_USER_ROLES = {"read:assets", "write:attributes", "read:insights"}  # del cliente "openremote"

# El proxy de OpenRemote tiene certificado autofirmado (en local, y en el VPS
# detrás de Cloudflare): no se verifica. Contra el VPS se llega por túnel SSH.
SSL_CTX = ssl.create_default_context()
SSL_CTX.check_hostname = False
SSL_CTX.verify_mode = ssl.CERT_NONE

ENV_PATH = Path(os.environ.get("PPC_ENV") or REPO / "infra/openremote/.env")


def load_env(path):
    env = {}
    for line in Path(path).read_text().splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            env[k.strip()] = v.strip().strip('"').strip("'")
    return env


def save_env(updates):
    """Escribe claves en el .env conservando el resto (y sus comentarios)."""
    lines = ENV_PATH.read_text().splitlines()
    pending = dict(updates)
    for i, line in enumerate(lines):
        key = line.split("=", 1)[0].strip()
        if "=" in line and not line.lstrip().startswith("#") and key in pending:
            lines[i] = f"{key}={pending.pop(key)}"
    lines += [f"{k}={v}" for k, v in pending.items()]
    ENV_PATH.write_text("\n".join(lines) + "\n")


def request(method, url, token=None, payload=None, form=None):
    headers = {}
    body = None
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if payload is not None:
        body = json.dumps(payload).encode()
        headers["Content-Type"] = "application/json"
    elif form is not None:
        body = urllib.parse.urlencode(form).encode()
        headers["Content-Type"] = "application/x-www-form-urlencoded"
    req = urllib.request.Request(url, data=body, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, context=SSL_CTX) as r:
            data = r.read()
            return json.loads(data) if data else None
    except urllib.error.HTTPError as e:
        sys.exit(f"{method} {url} -> {e.code}: {e.read().decode()[:400]}")


def password_token(base, client_id, password):
    return request("POST", f"{base}/auth/realms/master/protocol/openid-connect/token", form={
        "grant_type": "password", "client_id": client_id, "username": "admin", "password": password,
    })["access_token"]


@contextlib.contextmanager
def direct_grants(base, kc_token, client_id):
    """La API de OpenRemote sólo acepta tokens de su cliente "openremote", que
    no admite usuario y clave directos. Se habilitan sólo para pedir un token y
    se vuelven a cerrar enseguida."""
    clients = f"{base}/auth/admin/realms/master/clients"
    cid = request("GET", f"{clients}?clientId={client_id}", kc_token)[0]["id"]
    before = request("GET", f"{clients}/{cid}", kc_token)["directAccessGrantsEnabled"]
    request("PUT", f"{clients}/{cid}", kc_token, {"directAccessGrantsEnabled": True})
    try:
        yield
    finally:
        request("PUT", f"{clients}/{cid}", kc_token, {"directAccessGrantsEnabled": before})


def ensure_realm(base, kc_token, password):
    if any(r["realm"] == REALM for r in request("GET", f"{base}/auth/admin/realms", kc_token) or []):
        return
    with direct_grants(base, kc_token, "openremote"):
        or_token = password_token(base, "openremote", password)
    request("POST", f"{base}/api/master/realm", or_token, {
        "name": REALM, "displayName": "PPC", "enabled": True,
        "registrationAllowed": True, "registrationEmailAsUsername": True, "loginWithEmail": True,
        "rememberMe": True, "verifyEmail": False, "resetPasswordAllowed": False,
        "duplicateEmailsAllowed": False,
    })
    print(f"Realm {REALM} creado")


def ensure_default_roles(admin, token):
    default = f"{admin}/roles/default-roles-{REALM}/composites"
    current = request("GET", default, token) or []
    names = {r["name"] for r in current}
    missing = []
    if "restricted_user" not in names:
        missing.append(request("GET", f"{admin}/roles/restricted_user", token))
    orc = request("GET", f"{admin}/clients?clientId=openremote", token)[0]["id"]
    missing += [r for r in request("GET", f"{admin}/clients/{orc}/roles", token)
                if r["name"] in DEFAULT_USER_ROLES and r["name"] not in names]
    if missing:
        request("POST", default, token, missing)
    print(f"Usuario nuevo de {REALM}: restricted_user + {', '.join(sorted(DEFAULT_USER_ROLES))}")


def main():
    env = load_env(ENV_PATH)
    base = os.environ.get("OR_URL", "https://localhost").rstrip("/")
    origins = [o.strip().rstrip("/") for o in env.get("PORTAL_URLS", "").split(",") if o.strip()]
    if not origins:
        sys.exit(f"Falta PORTAL_URLS en {ENV_PATH}")

    token = password_token(base, "admin-cli", env["OR_ADMIN_PASSWORD"])
    ensure_realm(base, token, env["OR_ADMIN_PASSWORD"])
    admin = f"{base}/auth/admin/realms/{REALM}"

    # Registro, idioma y fuerza bruta. Sin SMTP no hay verificación de email
    # ni recuperación de contraseña.
    request("PUT", admin, token, {
        "registrationAllowed": True, "registrationEmailAsUsername": True,
        "loginWithEmailAllowed": True, "duplicateEmailsAllowed": False, "rememberMe": True,
        "internationalizationEnabled": True, "supportedLocales": ["es", "en"], "defaultLocale": "es",
        "bruteForceProtected": True,
        # Sesión de 30 días. El manager no toca un realm que ya existe al
        # arrancar, pero sí cuando se lo edita desde su consola: por eso los
        # compose llevan el mismo valor en OR_IDENTITY_SESSION_MAX_MINUTES
        "ssoSessionIdleTimeout": SESSION_SECONDS, "ssoSessionMaxLifespan": SESSION_SECONDS,
        # El portal renueva el token muchas veces con el mismo refresh token
        # (varias pestañas, reintentos sin red): no tiene que ser de un solo uso
        "revokeRefreshToken": False,
    })
    request("PUT", f"{base}/auth/admin/realms/master", token, {"bruteForceProtected": True})
    print(f"Realm {REALM}: registro con email, español por defecto (es, en), protección contra fuerza bruta, "
          f"sesión de {SESSION_SECONDS // 86400} días")
    ensure_default_roles(admin, token)

    client = {
        "clientId": PORTAL_CLIENT,
        "name": "Portal PPC",
        "enabled": True,
        "protocol": "openid-connect",
        "publicClient": True,             # SPA: no puede guardar secretos
        "standardFlowEnabled": True,      # Authorization Code
        "implicitFlowEnabled": False,
        "directAccessGrantsEnabled": False,
        "serviceAccountsEnabled": False,
        "fullScopeAllowed": True,         # incluye los roles de "openremote"
        "redirectUris": [o + "/*" for o in origins],
        "webOrigins": origins,
        "attributes": {
            "pkce.code.challenge.method": "S256",
            "post.logout.redirect.uris": "##".join(o + "/*" for o in origins),
            # El realm de OpenRemote da tokens de 60 s (el manager los fija
            # así); para el portal alcanza con renovar cada 5 minutos
            "access.token.lifespan": str(PORTAL_TOKEN_SECONDS),
        },
    }
    existing = request("GET", f"{admin}/clients?clientId={PORTAL_CLIENT}", token)
    if existing:
        merged = {**existing[0], **client,
                  "attributes": {**existing[0].get("attributes", {}), **client["attributes"]}}
        request("PUT", f"{admin}/clients/{existing[0]['id']}", token, merged)
        print(f"Cliente {PORTAL_CLIENT} actualizado: {', '.join(origins)}")
    else:
        request("POST", f"{admin}/clients", token, client)
        print(f"Cliente {PORTAL_CLIENT} creado: {', '.join(origins)}")

    for client_id, (name, roles, env_key) in SERVICE_CLIENTS.items():
        ensure_service_client(admin, token, client_id, name, roles, env_key, env)


def ensure_service_client(admin, token, client_id, name, roles, env_key, env):
    """Usuario de servicio con exactamente esos roles del cliente "openremote"."""
    existing = request("GET", f"{admin}/clients?clientId={client_id}", token)
    if not existing:
        request("POST", f"{admin}/clients", token, {
            "clientId": client_id,
            "name": name,
            "enabled": True,
            "protocol": "openid-connect",
            "publicClient": False,
            "serviceAccountsEnabled": True,   # client_credentials
            "standardFlowEnabled": False,
            "directAccessGrantsEnabled": False,
            "fullScopeAllowed": True,         # incluye los roles de "openremote"
        })
        existing = request("GET", f"{admin}/clients?clientId={client_id}", token)
        print(f"Cliente {client_id} creado")
    cid = existing[0]["id"]
    sa_user = request("GET", f"{admin}/clients/{cid}/service-account-user", token)["id"]

    # Los roles por defecto del realm incluyen restricted_user: se quitan
    mapped = request("GET", f"{admin}/users/{sa_user}/role-mappings/realm", token) or []
    defaults = [r for r in mapped if r["name"] == f"default-roles-{REALM}"]
    if defaults:
        request("DELETE", f"{admin}/users/{sa_user}/role-mappings/realm", token, defaults)

    # Roles del cliente "openremote": exactamente los pedidos (quita los que sobren)
    orc = request("GET", f"{admin}/clients?clientId=openremote", token)[0]["id"]
    mapping = f"{admin}/users/{sa_user}/role-mappings/clients/{orc}"
    current = request("GET", mapping, token) or []
    extra = [r for r in current if r["name"] not in roles]
    if extra:
        request("DELETE", mapping, token, extra)
    wanted = [r for r in request("GET", f"{admin}/clients/{orc}/roles", token) if r["name"] in roles]
    request("POST", mapping, token, wanted)
    print(f"Cliente {client_id}: roles {', '.join(sorted(roles))}")

    secret = request("GET", f"{admin}/clients/{cid}/client-secret", token)["value"]
    if env.get(f"{env_key}_SECRET") != secret or env.get(f"{env_key}_ID") != client_id:
        save_env({f"{env_key}_ID": client_id, f"{env_key}_SECRET": secret})
        print(f"Secret de {client_id} guardado en {ENV_PATH} ({env_key}_SECRET)")


if __name__ == "__main__":
    main()
