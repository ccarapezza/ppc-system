#!/usr/bin/env python3
"""Deja OpenRemote/Keycloak listo para PPC (idempotente: se puede repetir).

Realm ppc:
  - lo crea si falta (por la API de OpenRemote, que arma sus clientes y roles);
  - registro abierto con el email como usuario;
  - correo del realm, verificación de email y «Olvidé mi contraseña»:
    activados si el .env tiene los datos del correo (los mismos SMTP_* con
    que el portal manda las invitaciones). Sin esos datos, desactivados.
    Con la verificación, cada cuenta confirma su email con un link (sirve
    24 horas) al registrarse, o al próximo ingreso si ya existía; el portal
    la exige para unirse a un grupo. El link de «Olvidé mi contraseña» sirve
    30 minutos y al seguirlo se cierran las demás sesiones de la cuenta. Las
    plantillas de los correos están en
    infra/openremote/deployment/keycloak/themes/openremote/email;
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
  SMTP_HOST, SMTP_PORT, SMTP_SECURITY, SMTP_USER, SMTP_PASSWORD, MAIL_FROM
                      (opcionales) el servicio de correo; ver infra/vps/.env.example
Variables opcionales: OR_URL (por defecto https://localhost).
"""
import contextlib
import json
import os
import re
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
# Cuánto sirve el link de «Olvidé mi contraseña» (Keycloak trae 5 minutos:
# poco para un correo que puede tardar en llegar)
RESET_LINK_SECONDS = 30 * 60
# Cuánto sirve el link para confirmar el email: un día, porque se puede abrir
# tarde y no da acceso a nada que no tenga ya quien lee esa casilla
VERIFY_LINK_SECONDS = 24 * 3600
# Copia del flujo "reset credentials" de Keycloak, con un paso más
RESET_FLOW = "ppc reset credentials"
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


# El token de administración de Keycloak dura un minuto, y contra el VPS (por
# el túnel SSH) el script tarda más que eso. Se pide uno nuevo cuando vence:
# los anteriores siguen sirviendo como nombre del de administración.
_ADMIN = {"tokens": set(), "current": None, "renew": None}


def admin_token(renew):
    token = renew()
    _ADMIN.update(current=token, renew=renew)
    _ADMIN["tokens"].add(token)
    return token


def request(method, url, token=None, payload=None, form=None, _retry=True):
    if token in _ADMIN["tokens"]:
        token = _ADMIN["current"]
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
        if e.code == 401 and _retry and token in _ADMIN["tokens"]:
            admin_token(_ADMIN["renew"])
            return request(method, url, token, payload, form, _retry=False)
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


def smtp_settings(env):
    """El correo del realm, de las mismas variables con que el portal manda las
    invitaciones (ppc-web-portal/src/lib/server/mail/config.ts). None si no hay."""
    host = env.get("SMTP_HOST", "").strip()
    if not host:
        return None
    port = env.get("SMTP_PORT", "").strip() or "587"
    if not port.isdigit() or not 0 < int(port) < 65536:
        sys.exit("SMTP_PORT no es un puerto")
    security = env.get("SMTP_SECURITY", "").strip().lower() or ("tls" if port == "465" else "starttls")
    if security not in ("starttls", "tls", "none"):
        sys.exit("SMTP_SECURITY tiene que ser starttls, tls o none")
    user, password = env.get("SMTP_USER", "").strip(), env.get("SMTP_PASSWORD", "")
    if bool(user) != bool(password):
        sys.exit("SMTP_USER y SMTP_PASSWORD van juntos")
    if security == "none" and user:
        sys.exit("SMTP_SECURITY=none mandaría la clave sin cifrar: sólo sirve sin usuario")
    # "Nombre <dirección>" o la dirección sola
    sender = env.get("MAIL_FROM", "").strip()
    named = re.fullmatch(r'([^<>"]*)<([^<>\s]+)>', sender)
    name, address = (named.group(1).strip(), named.group(2)) if named else ("", sender)
    if not re.fullmatch(r"[^@\s<>]+@[^@\s<>]+\.[A-Za-z]{2,}", address):
        sys.exit("Falta MAIL_FROM, o no es un remitente válido")
    smtp = {
        "host": host, "port": port, "from": address,
        "ssl": str(security == "tls").lower(), "starttls": str(security == "starttls").lower(),
        "auth": str(bool(user)).lower(),
    }
    if name:
        smtp["fromDisplayName"] = name
    if user:
        smtp.update(user=user, password=password)
    return smtp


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


def ensure_reset_flow(admin, token):
    """Seguir el link de «Olvidé mi contraseña» cierra las demás sesiones de la
    cuenta: quien haya entrado con la clave vieja queda afuera.

    Keycloak sólo las cierra si el formulario de clave nueva lo pide, y el de
    OpenRemote no lo pide. Se logra con un paso más al final del flujo de
    recuperación: el limitador de sesiones, con tope 1 y «cerrar las más
    viejas». Corre recién cuando alguien sigue el link del correo (no cuando
    se lo pide), y sólo en este flujo: el ingreso normal no tiene tope."""
    flows = f"{admin}/authentication/flows"
    ours = f"{flows}/{urllib.parse.quote(RESET_FLOW)}"
    if not any(f["alias"] == RESET_FLOW for f in request("GET", flows, token)):
        request("POST", f"{flows}/{urllib.parse.quote('reset credentials')}/copy", token, {"newName": RESET_FLOW})

    def limiter():
        return next((e for e in request("GET", f"{ours}/executions", token)
                     if e.get("providerId") == "user-session-limits"), None)

    step = limiter()
    if not step:
        request("POST", f"{ours}/executions/execution", token, {"provider": "user-session-limits"})
        step = limiter()
    if step["requirement"] != "REQUIRED":
        request("PUT", f"{ours}/executions", token, {**step, "requirement": "REQUIRED"})
    config = {"alias": "ppc-cerrar-otras-sesiones", "config": {
        "userRealmLimit": "1", "userClientLimit": "0", "behavior": "Terminate oldest session", "errorMessage": "",
    }}
    if step.get("authenticationConfig"):
        request("PUT", f"{admin}/authentication/config/{step['authenticationConfig']}", token,
                {"id": step["authenticationConfig"], **config})
    else:
        request("POST", f"{admin}/authentication/executions/{step['id']}/config", token, config)
    request("PUT", admin, token, {"resetCredentialsFlow": RESET_FLOW})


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

    token = admin_token(lambda: password_token(base, "admin-cli", env["OR_ADMIN_PASSWORD"]))
    ensure_realm(base, token, env["OR_ADMIN_PASSWORD"])
    admin = f"{base}/auth/admin/realms/{REALM}"

    # Registro, idioma y fuerza bruta. «Olvidé mi contraseña» manda un correo:
    # se activa sólo si hay con qué mandarlo. El manager no pisa este correo
    # cuando se edita el realm desde su consola (sólo completa el que falta, y
    # con sus propias variables OR_EMAIL_*, que acá no se usan).
    smtp = smtp_settings(env)
    attributes = (request("GET", admin, token) or {}).get("attributes") or {}
    request("PUT", admin, token, {
        "smtpServer": smtp or {}, "resetPasswordAllowed": smtp is not None, "verifyEmail": smtp is not None,
        "actionTokenGeneratedByUserLifespan": RESET_LINK_SECONDS,
        "attributes": {**attributes, "actionTokenGeneratedByUserLifespan.verify-email": str(VERIFY_LINK_SECONDS)},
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
    ensure_reset_flow(admin, token)
    if smtp:
        how = "TLS" if smtp["ssl"] == "true" else "STARTTLS" if smtp["starttls"] == "true" else "sin cifrar"
        print(f"Realm {REALM}: correo por {smtp['host']}:{smtp['port']} ({how}), de parte de {smtp['from']}; "
              f"«Olvidé mi contraseña» activado (el link sirve {RESET_LINK_SECONDS // 60} minutos y cierra las demás sesiones); "
              f"verificación de email activada (el link sirve {VERIFY_LINK_SECONDS // 3600} horas)")
    else:
        print(f"Realm {REALM}: sin correo configurado (SMTP_HOST); «Olvidé mi contraseña» y verificación de email desactivados")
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
