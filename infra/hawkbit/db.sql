-- Base y usuario propios de hawkBit en el PostgreSQL de OpenRemote (idempotente).
-- Uso: psql -U postgres -v ON_ERROR_STOP=1 -v pw=<clave> < db.sql
SELECT 'CREATE ROLE hawkbit LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'hawkbit') \gexec
ALTER ROLE hawkbit LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD :'pw';
SELECT 'CREATE DATABASE hawkbit OWNER hawkbit' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'hawkbit') \gexec
REVOKE CONNECT ON DATABASE hawkbit FROM PUBLIC;
