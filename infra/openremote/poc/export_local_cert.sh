#!/bin/sh
# Exporta el certificado autofirmado del stack local de OpenRemote, para que
# procesos Node (el servidor del portal) confíen en https://localhost sin
# desactivar la verificación TLS:
#   NODE_EXTRA_CA_CERTS=infra/openremote/certs/localhost.pem
# En el VPS no hace falta: el certificado es público.
set -e
DIR="$(cd "$(dirname "$0")/.." && pwd)/certs"
mkdir -p "$DIR"
echo | openssl s_client -connect localhost:443 -servername localhost 2>/dev/null \
  | openssl x509 -outform PEM > "$DIR/localhost.pem"
openssl x509 -in "$DIR/localhost.pem" -noout -subject -enddate
echo "Guardado en $DIR/localhost.pem"
