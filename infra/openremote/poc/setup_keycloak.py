#!/usr/bin/env python3
"""Configura en Keycloak lo que OpenRemote no expone (idempotente).

Realm ppc:
  - idioma: español por defecto, inglés como alternativa;
  - cliente "ppc-portal": cliente OIDC público (Authorization Code + PKCE)
    para el portal Next.js. Sus tokens llevan los roles del cliente
    "openremote", así que sirven directamente contra la API de OpenRemote.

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


if __name__ == "__main__":
    main()
