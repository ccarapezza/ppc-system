#!/bin/sh
# Prepara hawkBit (idempotente): secretos, base de datos, claves y certificados.
#
# Todo lo secreto queda FUERA del repo:
#   infra/hawkbit/.env       contraseñas de hawkBit (gitignored)
#   infra/hawkbit/certs/     clave y certificado del proxy TLS (gitignored)
#   ~/.ppc-ota-keys/         claves privadas de firma y de la CA de las placas
#
# ~/.ppc-ota-keys es IRREEMPLAZABLE: sin la clave de firma no se puede volver
# a actualizar ninguna placa ya vendida. Respaldarla offline.
set -eu
cd "$(dirname "$0")"
KEYS="${PPC_OTA_KEYS:-$HOME/.ppc-ota-keys}"
PG_CONTAINER="${PG_CONTAINER:-openremote-postgresql-1}"
# Nombres con los que las placas ven los servidores (MQTT y OTA). BearSSL sólo
# compara nombres DNS, por eso las IP van también como DNS.
BOARD_HOSTS="${BOARD_HOSTS:-localhost}"

umask 077
rand() { openssl rand -base64 30 | tr -d '/+=\n' | cut -c1-32; }

# 1. Contraseñas
if [ ! -f .env ]; then
  printf 'HAWKBIT_VERSION=1.2.0\nHAWKBIT_DB_PASSWORD=%s\nHAWKBIT_ADMIN_PASSWORD=%s\n' "$(rand)" "$(rand)" > .env
  echo "creado .env con contraseñas aleatorias"
fi
. ./.env

# 2. Base y usuario propios en el PostgreSQL de OpenRemote
docker exec -i "$PG_CONTAINER" psql -q -U postgres -v ON_ERROR_STOP=1 -v pw="$HAWKBIT_DB_PASSWORD" <<'SQL'
SELECT 'CREATE ROLE hawkbit LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'hawkbit') \gexec
ALTER ROLE hawkbit LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD :'pw';
SELECT 'CREATE DATABASE hawkbit OWNER hawkbit' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'hawkbit') \gexec
REVOKE CONNECT ON DATABASE hawkbit FROM PUBLIC;
SQL
echo "base hawkbit lista"

# 3. Claves de firma de firmware (principal y de respaldo) y CA de las placas
mkdir -p "$KEYS"; chmod 700 "$KEYS"
for k in sign-primary sign-backup; do
  if [ ! -f "$KEYS/$k.key" ]; then
    openssl ecparam -name prime256v1 -genkey -noout -out "$KEYS/$k.key"
    echo "clave de firma creada: $KEYS/$k.key"
  fi
  openssl ec -in "$KEYS/$k.key" -pubout -out "$KEYS/$k.pub" 2>/dev/null
done
if [ ! -f "$KEYS/ca.key" ]; then
  openssl ecparam -name prime256v1 -genkey -noout -out "$KEYS/ca.key"
  openssl req -x509 -new -key "$KEYS/ca.key" -sha256 -days 7300 -subj "/CN=PPC Device CA" -out "$KEYS/ca.pem" \
    -addext "basicConstraints=critical,CA:TRUE,pathlen:0" -addext "keyUsage=critical,keyCertSign,cRLSign"
  echo "CA de las placas creada (20 años)"
fi

# 4. Certificado de los servidores de las placas (OTA y MQTT). Se vuelve a emitir
#    con cada corrida: las placas confían en la CA, así que se puede renovar sin
#    tocarlas. Empieza a valer desde la fecha de la CA: una placa que todavía no
#    tiene hora de internet valida con la fecha de su firmware.
mkdir -p certs
[ -f certs/server.key ] || openssl ecparam -name prime256v1 -genkey -noout -out certs/server.key
since=$(date -u -d "$(openssl x509 -in "$KEYS/ca.pem" -noout -startdate | cut -d= -f2)" +%Y%m%d%H%M%SZ)
until=$(date -u -d "+397 days" +%Y%m%d%H%M%SZ)
san=""
for h in $(echo "$BOARD_HOSTS" | tr ',' ' '); do
  san="${san}DNS:$h,"
  echo "$h" | grep -Eq '^[0-9.]+$' && san="${san}IP:$h,"
done
openssl req -new -key certs/server.key -subj "/CN=$(echo "$BOARD_HOSTS" | cut -d, -f1)" \
  | openssl x509 -req -sha256 -not_before "$since" -not_after "$until" -CA "$KEYS/ca.pem" -CAkey "$KEYS/ca.key" -CAcreateserial \
      -extfile /dev/fd/3 -out certs/server.pem.new 3<<EXT 2>/dev/null
basicConstraints=CA:FALSE
keyUsage=critical,digitalSignature
extendedKeyUsage=serverAuth
subjectAltName=${san%,}
EXT
openssl verify -CAfile "$KEYS/ca.pem" certs/server.pem.new >/dev/null
cat certs/server.pem.new > certs/server.pem && rm certs/server.pem.new  # mismo archivo: está montado en nginx
cp "$KEYS/ca.pem" certs/ca.pem
# nginx corre como root al arrancar y lee la clave; los demás no
chmod 600 certs/server.key; chmod 644 certs/server.pem certs/ca.pem
echo "certificado del proxy emitido para: $BOARD_HOSTS (397 días)"
