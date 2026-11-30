#!/bin/sh
# Emite el certificado de los servidores de las placas (MQTT y OTA), firmado
# por la CA que traen las placas (~/.ppc-ota-keys/ca.key, que no sale de la PC).
#
#   issue_cert.sh DIR HOSTS      p. ej. issue_cert.sh certs mqtt.cc-lab.space,ota.cc-lab.space
#
# Deja en DIR: server.key (se crea una vez y se conserva), server.pem y ca.pem.
# Se puede volver a emitir cuando haga falta: las placas confían en la CA, así
# que se renueva sin tocarlas. Vale 397 días.
set -eu
DIR="$1"; HOSTS="$2"
KEYS="${PPC_OTA_KEYS:-$HOME/.ppc-ota-keys}"
[ -f "$KEYS/ca.key" ] || { echo "falta la CA en $KEYS (./setup.sh la crea)" >&2; exit 1; }
umask 077
mkdir -p "$DIR"
[ -f "$DIR/server.key" ] || openssl ecparam -name prime256v1 -genkey -noout -out "$DIR/server.key"
# Empieza a valer desde la fecha de la CA: una placa que todavía no tiene hora
# de internet valida con la fecha de su firmware.
since=$(date -u -d "$(openssl x509 -in "$KEYS/ca.pem" -noout -startdate | cut -d= -f2)" +%Y%m%d%H%M%SZ)
until=$(date -u -d "+397 days" +%Y%m%d%H%M%SZ)
# BearSSL sólo compara nombres DNS, por eso las IP van también como DNS
san=""
for h in $(echo "$HOSTS" | tr ',' ' '); do
  san="${san}DNS:$h,"
  echo "$h" | grep -Eq '^[0-9.]+$' && san="${san}IP:$h,"
done
openssl req -new -key "$DIR/server.key" -subj "/CN=$(echo "$HOSTS" | cut -d, -f1)" \
  | openssl x509 -req -sha256 -not_before "$since" -not_after "$until" -CA "$KEYS/ca.pem" -CAkey "$KEYS/ca.key" -CAcreateserial \
      -extfile /dev/fd/3 -out "$DIR/server.pem.new" 3<<EXT 2>/dev/null
basicConstraints=CA:FALSE
keyUsage=critical,digitalSignature
extendedKeyUsage=serverAuth
subjectAltName=${san%,}
EXT
openssl verify -CAfile "$KEYS/ca.pem" "$DIR/server.pem.new" >/dev/null
cat "$DIR/server.pem.new" > "$DIR/server.pem" && rm "$DIR/server.pem.new"  # mismo archivo: está montado en nginx
cp "$KEYS/ca.pem" "$DIR/ca.pem"
# nginx corre como root al arrancar y lee la clave; los demás no
chmod 600 "$DIR/server.key"; chmod 644 "$DIR/server.pem" "$DIR/ca.pem"
echo "certificado de las placas emitido para: $HOSTS (397 días)"
