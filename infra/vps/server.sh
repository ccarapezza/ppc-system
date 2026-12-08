#!/bin/sh
# Maneja PPC en el VPS. Corre en el VPS; deploy.sh lo llama por SSH.
#
#   server.sh up          construye y levanta todo (idempotente)
#   server.sh ps          estado de los contenedores
#   server.sh logs [svc]  últimos logs
#   server.sh restart svc reinicia un servicio (p. ej. keycloak, para que tome
#                         una plantilla de correo nueva)
#   server.sh certs       toma un certificado renovado (nginx; el broker solo)
#   server.sh consola     levanta la consola de hawkBit (127.0.0.1:8088)
#   server.sh down        baja todo (los datos quedan en los volúmenes)
set -eu
cd "$(dirname "$0")"
PPC_HOME="${PPC_HOME:-/opt/ppc}"
ENV_FILE="$PPC_HOME/.env"
[ -f "$ENV_FILE" ] || { echo "falta $ENV_FILE (lo sube deploy.sh)" >&2; exit 1; }
dc() { docker compose --env-file "$ENV_FILE" "$@"; }
# Corre un .sql que crea un usuario con su clave (:'pw'). La clave va por la
# entrada, no como argumento: así no queda a la vista en la lista de procesos
# del VPS. printf es parte del shell, no un programa aparte.
db_sql() {
  {
    printf '%s\n' "\\set pw '$(printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e "s/'/''/g")'"
    cat "$2"
  } | dc exec -T postgresql psql -q -U postgres -v ON_ERROR_STOP=1
}

case "${1:-}" in
  up)
    mkdir -p "$PPC_HOME/data"
    # Sin atestaciones: llevan fecha, y una imagen "nueva" en cada build haría
    # reiniciar el broker (y cortar las placas) aunque nada haya cambiado
    BUILDX_NO_DEFAULT_ATTESTATIONS=1 dc build --pull
    # hawkBit y el portal necesitan su base antes de arrancar, y Keycloak y
    # OpenRemote la clave del superusuario
    dc up -d --wait postgresql
    pw=$(sed -n 's/^PG_SUPERUSER_PASSWORD=//p' "$ENV_FILE")
    [ -n "$pw" ] || { echo "falta PG_SUPERUSER_PASSWORD en $ENV_FILE (lo agrega deploy.sh)" >&2; exit 1; }
    db_sql "$pw" pg-superuser.sql
    pw=$(sed -n 's/^HAWKBIT_DB_PASSWORD=//p' "$ENV_FILE")
    db_sql "$pw" ../hawkbit/db.sql
    pw=$(sed -n 's/^PORTAL_DB_PASSWORD=//p' "$ENV_FILE")
    [ -n "$pw" ] || { echo "falta PORTAL_DB_PASSWORD en $ENV_FILE (lo agrega deploy.sh)" >&2; exit 1; }
    db_sql "$pw" portal-db.sql
    dc up -d --remove-orphans
    # nginx relee su config sin cortar las descargas en curso
    dc exec -T ddi-proxy nginx -c /etc/nginx/ppc/nginx.conf -t -q && dc exec -T ddi-proxy nginx -c /etc/nginx/ppc/nginx.conf -s reload
    dc ps --format 'table {{.Service}}\t{{.Status}}'
    ;;
  ps) dc ps -a --format 'table {{.Service}}\t{{.Status}}\t{{.Ports}}' ;;
  logs) shift; dc logs --tail 80 "$@" ;;
  restart)
    shift
    [ $# -gt 0 ] || { echo "¿qué servicio? (server.sh ps los lista)" >&2; exit 1; }
    dc restart "$@" && dc ps --format 'table {{.Service}}\t{{.Status}}' "$@"
    ;;
  certs) dc exec -T ddi-proxy nginx -c /etc/nginx/ppc/nginx.conf -s reload && echo "nginx tomó el certificado; el broker lo toma solo en 1 min" ;;
  consola) dc --profile consola up -d hawkbit-ui && echo "consola en 127.0.0.1:8088 (túnel SSH). Bajarla: server.sh consola-off" ;;
  consola-off) dc --profile consola stop hawkbit-ui ;;
  down) dc --profile consola --profile tunel down ;;
  *) sed -n '2,12p' "$0"; exit 1 ;;
esac
