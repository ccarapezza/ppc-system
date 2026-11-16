#!/usr/bin/env python3
"""Configura en Keycloak lo que OpenRemote no expone (idempotente).

Realm ppc:
  - idioma: español por defecto, inglés como alternativa;
  - cliente "ppc-portal": cliente OIDC público (Authorization Code + PKCE)
    para el portal Next.js. Sus tokens llevan los roles del cliente
    "openremote", así que sirven directamente contra la API de OpenRemote;
  - cliente "ppc-linker": usuario de servicio del servidor del portal para
    vincular placas por código (permisos mínimos). Su secret queda en
    infra/openremote/.env como OR_LINKER_CLIENT_SECRET.

Uso:
  python3 setup_keycloak.py

Lee de infra/openremote/.env:
  OR_ADMIN_PASSWORD   clave del admin (se usa admin-cli del realm master)
  PORTAL_URLS         orígenes del portal separados por coma
                      (p. ej. http://localhost:3001,https://app.cc-lab.space)
Variables opcionales: OR_URL (por defecto https://localhost).
"""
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
LINKER_CLIENT = "ppc-linker"
LINKER_ROLES = {"read:assets", "write:assets"}

# Certificado autofirmado en local. En el VPS quitar esto.
SSL_CTX = ssl.create_default_context()
SSL_CTX.check_hostname = False
SSL_CTX.verify_mode = ssl.CERT_NONE


def load_env(path):
    env = {}
    for line in Path(path).read_text().splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            env[k.strip()] = v.strip().strip('"').strip("'")
    return env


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


def main():
    env = load_env(REPO / "infra/openremote/.env")
    base = os.environ.get("OR_URL", "https://localhost").rstrip("/") + "/auth"
    origins = [o.strip().rstrip("/") for o in env.get("PORTAL_URLS", "").split(",") if o.strip()]
    if not origins:
        sys.exit("Falta PORTAL_URLS en infra/openremote/.env")

    token = request("POST", f"{base}/realms/master/protocol/openid-connect/token", form={
        "grant_type": "password", "client_id": "admin-cli",
        "username": "admin", "password": env["OR_ADMIN_PASSWORD"],
    })["access_token"]
    admin = f"{base}/admin/realms/{REALM}"

    # Idioma del login y de los emails
    request("PUT", admin, token, {
        "internationalizationEnabled": True,
        "supportedLocales": ["es", "en"],
        "defaultLocale": "es",
    })
    print("Realm ppc: español por defecto (es, en)")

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

    ensure_linker(admin, token)


def ensure_linker(admin, token):
    """Usuario de servicio con el que el servidor del portal vincula placas.
    Permisos mínimos: buscar assets y administrar vínculos usuario-asset.
    No puede escribir atributos (controlar placas) ni reglas."""
    existing = request("GET", f"{admin}/clients?clientId={LINKER_CLIENT}", token)
    if not existing:
        request("POST", f"{admin}/clients", token, {
            "clientId": LINKER_CLIENT,
            "name": "Portal PPC: vinculación de placas",
            "enabled": True,
            "protocol": "openid-connect",
            "publicClient": False,
            "serviceAccountsEnabled": True,   # client_credentials
            "standardFlowEnabled": False,
            "directAccessGrantsEnabled": False,
            "fullScopeAllowed": True,         # incluye los roles de "openremote"
        })
        existing = request("GET", f"{admin}/clients?clientId={LINKER_CLIENT}", token)
        print(f"Cliente {LINKER_CLIENT} creado")
    cid = existing[0]["id"]
    sa_user = request("GET", f"{admin}/clients/{cid}/service-account-user", token)["id"]

    # Los roles por defecto del realm incluyen restricted_user: se quitan
    mapped = request("GET", f"{admin}/users/{sa_user}/role-mappings/realm", token) or []
    defaults = [r for r in mapped if r["name"] == f"default-roles-{REALM}"]
    if defaults:
        request("DELETE", f"{admin}/users/{sa_user}/role-mappings/realm", token, defaults)

    # Roles del cliente "openremote": exactamente LINKER_ROLES (quita los que sobren)
    orc = request("GET", f"{admin}/clients?clientId=openremote", token)[0]["id"]
    mapping = f"{admin}/users/{sa_user}/role-mappings/clients/{orc}"
    current = request("GET", mapping, token) or []
    extra = [r for r in current if r["name"] not in LINKER_ROLES]
    if extra:
        request("DELETE", mapping, token, extra)
    wanted = [r for r in request("GET", f"{admin}/clients/{orc}/roles", token)
              if r["name"] in LINKER_ROLES]
    request("POST", mapping, token, wanted)
    print(f"Cliente {LINKER_CLIENT}: roles {', '.join(sorted(LINKER_ROLES))}")

    secret = request("GET", f"{admin}/clients/{cid}/client-secret", token)["value"]
    env_path = REPO / "infra/openremote/.env"
    env = load_env(env_path)
    if env.get("OR_LINKER_CLIENT_SECRET") != secret:
        lines = [l for l in env_path.read_text().splitlines()
                 if not l.startswith(("OR_LINKER_CLIENT_ID=", "OR_LINKER_CLIENT_SECRET="))]
        lines += [f"OR_LINKER_CLIENT_ID={LINKER_CLIENT}", f"OR_LINKER_CLIENT_SECRET={secret}"]
        env_path.write_text("\n".join(lines) + "\n")
        print(f"Secret de {LINKER_CLIENT} guardado en infra/openremote/.env (OR_LINKER_CLIENT_SECRET)")


if __name__ == "__main__":
    main()
