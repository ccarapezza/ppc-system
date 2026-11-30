#!/bin/bash
# Corre una herramienta de administración de esta PC contra el VPS.
#
#   infra/vps/admin.sh python3 infra/openremote/poc/setup_keycloak.py
#   infra/vps/admin.sh infra/factory/board.py register --port /dev/ttyUSB0 --type board
#   infra/vps/admin.sh python3 infra/hawkbit/ota.py release ppc-sim
#   infra/vps/admin.sh            (sin comando: deja el túnel abierto, Ctrl+C cierra)
#
# Abre un túnel SSH a lo que en el VPS sólo escucha en 127.0.0.1 y le pasa a
# la herramienta la configuración de infra/vps/.env:
#   OpenRemote    https://127.0.0.1:19443  (proxy, autofirmado: viaja por SSH)
#   hawkBit       http://127.0.0.1:18090   (API de gestión)
#   consola       http://127.0.0.1:18088   (si está levantada: server.sh consola)
#   MQTT admin    127.0.0.1:11883          (MQTT Explorer, usuario MQTT_ADMIN_USER)
#   devices.json  por SSH, en PPC_HOME/data
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
export PPC_ENV="$HERE/.env"
[ -f "$PPC_ENV" ] || { echo "falta $PPC_ENV (lo crea deploy.sh)" >&2; exit 1; }
set -a; . "$PPC_ENV"; set +a

SOCK="${XDG_RUNTIME_DIR:-/tmp}/ppc-admin-$$.sock"
ssh -fN -M -S "$SOCK" -o ExitOnForwardFailure=yes \
  -L 127.0.0.1:19443:127.0.0.1:9443 -L 127.0.0.1:18090:127.0.0.1:8090 \
  -L 127.0.0.1:18088:127.0.0.1:8088 -L 127.0.0.1:11883:127.0.0.1:1883 "$VPS_SSH"
trap 'ssh -S "$SOCK" -O exit "$VPS_SSH" 2>/dev/null || true' EXIT

export OR_URL=https://127.0.0.1:19443
export HAWKBIT_MGMT=http://127.0.0.1:18090/rest/v1
export MQTT_DEVICES_SSH="$VPS_SSH:$PPC_HOME/data/devices.json"
if [ $# -eq 0 ]; then
  echo "túnel abierto a $VPS_SSH (Ctrl+C para cerrar)"
  while sleep 3600; do :; done
fi
"$@"
