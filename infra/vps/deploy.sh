#!/bin/bash
# Despliega PPC en el VPS desde esta PC (idempotente).
#
#   infra/vps/deploy.sh
#
# 1. Crea infra/vps/.env con contraseñas aleatorias si no existe.
# 2. Emite (o renueva) el certificado de las placas con la CA de esta PC.
# 3. Sube el código (lo que está en git, sin archivos ignorados) a PPC_HOME/src
#    y los secretos (.env, certificado, túnel) a PPC_HOME, con permisos 600.
# 4. En el VPS: construye y levanta todo (server.sh up).
#
# Las claves de la CA y de firma (~/.ppc-ota-keys) nunca salen de esta PC.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../.." && pwd)
ENV="$HERE/.env"
umask 077

rand() { openssl rand -base64 30 | tr -d '/+=\n' | cut -c1-32; }

# 1. Configuración
if [ ! -f "$ENV" ]; then
  awk -v a="$(rand)" -v b="$(rand)" -v c="$(rand)" -v d="$(rand)" -v e="$(rand)" -v f="$(rand)" '
    /^OR_ADMIN_PASSWORD=$/      { print $0 a; next }
    /^PG_SUPERUSER_PASSWORD=$/  { print $0 f; next }
    /^HAWKBIT_DB_PASSWORD=$/    { print $0 b; next }
    /^HAWKBIT_ADMIN_PASSWORD=$/ { print $0 c; next }
    /^MQTT_ADMIN_PASSWORD=$/    { print $0 d; next }
    /^PORTAL_DB_PASSWORD=$/     { print $0 e; next }
    { print }' "$HERE/.env.example" > "$ENV"
  echo "creado $ENV con contraseñas aleatorias: completar TUNNEL_ID y volver a correr"
  exit 1
fi
# Un .env viejo puede no tener alguna clave que se sumó después: se genera (la
# base la toma en cada despliegue)
add_secret() { # nombre comentario
  grep -q "^$1=." "$ENV" && return
  sed -i "/^$1=\$/d" "$ENV"
  printf '\n# %s\n%s=%s\n' "$2" "$1" "$(rand)" >> "$ENV"
  echo "agregada $1 a $ENV"
}
add_secret PORTAL_DB_PASSWORD "Portal: base propia (grupos)"
add_secret PG_SUPERUSER_PASSWORD "Superusuario del PostgreSQL (Keycloak y OpenRemote entran con él)"
set -a; . "$ENV"; set +a
: "${VPS_SSH:?}" "${PPC_HOME:?}" "${TUNNEL_ID:?falta TUNNEL_ID en $ENV}" "${BOARD_HOSTS:?}"
CREDS="$HOME/.cloudflared/$TUNNEL_ID.json"
[ -f "$CREDS" ] || { echo "falta la credencial del túnel: $CREDS" >&2; exit 1; }

# 2. Certificado de las placas: se renueva si vence en menos de 30 días o si
#    cambiaron los nombres
CERTS="$HERE/certs"
want=$(echo "$BOARD_HOSTS" | tr ',' '\n' | sort | tr '\n' ' ')
have=$( [ -f "$CERTS/server.pem" ] && openssl x509 -in "$CERTS/server.pem" -noout -ext subjectAltName 2>/dev/null \
  | grep -o 'DNS:[^,]*' | cut -d: -f2 | sort | tr '\n' ' ' || true)
if [ "$want" != "$have" ] || ! openssl x509 -in "$CERTS/server.pem" -noout -checkend 2592000 >/dev/null 2>&1; then
  "$REPO/infra/hawkbit/issue_cert.sh" "$CERTS" "$BOARD_HOSTS"
fi

# 3. Armar lo que se sube
STAGE=$(mktemp -d); trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/src" "$STAGE/secret/certs" "$STAGE/secret/cloudflared"
(cd "$REPO" && git ls-files -co --exclude-standard -z -- \
    infra/vps infra/hawkbit/nginx.conf infra/hawkbit/db.sql infra/openremote/deployment ppc-backend ppc-web-portal \
  | while IFS= read -r -d '' f; do [ -e "$f" ] && printf '%s\0' "$f"; done \
  | xargs -0 cp --parents -t "$STAGE/src")
(cd "$REPO" && git describe --always --dirty) > "$STAGE/src/REVISION"
cp "$ENV" "$STAGE/secret/.env"
cp "$CERTS/server.pem" "$CERTS/server.key" "$CERTS/ca.pem" "$STAGE/secret/certs/"
cp "$CREDS" "$STAGE/secret/cloudflared/"
cat > "$STAGE/secret/cloudflared/config.yml" <<YML
tunnel: $TUNNEL_ID
credentials-file: /etc/cloudflared/$TUNNEL_ID.json
ingress:
  - hostname: $PORTAL_HOSTNAME
    service: http://portal:3000
  # Proxy de OpenRemote (Keycloak en /auth): adentro el certificado es
  # autofirmado; hacia afuera Cloudflare pone el suyo
  - hostname: $OR_HOSTNAME
    service: https://proxy:443
    originRequest:
      noTLSVerify: true
  - service: http_status:404
YML
case "$(cat "$STAGE/src/REVISION")" in *-dirty) echo "aviso: hay cambios sin commitear; se suben igual" ;; esac

ssh "$VPS_SSH" "[ -d '$PPC_HOME' ] || sudo -n install -d -o \$(id -u) -g \$(id -g) -m 750 '$PPC_HOME'"
# El código es legible por todos (los contenedores lo leen con otro usuario);
# los secretos no
rsync -a --delete --chmod=go+rX "$STAGE/src/" "$VPS_SSH:$PPC_HOME/src/"
rsync -a --chmod=D700,F600 "$STAGE/secret/" "$VPS_SSH:$PPC_HOME/"
echo "subido $(cat "$STAGE/src/REVISION") a $VPS_SSH:$PPC_HOME"

# 4. Levantar
ssh "$VPS_SSH" "PPC_HOME='$PPC_HOME' '$PPC_HOME/src/infra/vps/server.sh' up"
