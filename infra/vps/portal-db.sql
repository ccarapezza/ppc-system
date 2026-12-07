-- Base y usuario propios del portal (grupos e invitaciones) en el PostgreSQL
-- de OpenRemote (idempotente). Las tablas las crea el portal al arrancar.
-- Uso: psql -U postgres -v ON_ERROR_STOP=1 -v pw=<clave> < portal-db.sql
SELECT 'CREATE ROLE ppc_portal LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'ppc_portal') \gexec
-- Pocas conexiones: el PostgreSQL tiene 50 en total y son, antes que nada, de OpenRemote
ALTER ROLE ppc_portal LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE CONNECTION LIMIT 6 PASSWORD :'pw';
SELECT 'CREATE DATABASE ppc_portal OWNER ppc_portal' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'ppc_portal') \gexec
REVOKE CONNECT ON DATABASE ppc_portal FROM PUBLIC;
