-- Clave del superusuario (postgres) del PostgreSQL de PPC (idempotente).
-- La imagen de OpenRemote lo crea con la clave de fábrica; Keycloak y el
-- manager entran con él por la red (KC_DB_PASSWORD y OR_DB_PASSWORD en
-- compose.yml). server.sh entra por el socket local, que no pide clave.
-- Uso: psql -U postgres -v ON_ERROR_STOP=1 -v pw=<clave> < pg-superuser.sql
ALTER ROLE postgres PASSWORD :'pw';
