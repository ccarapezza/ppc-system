// Un PostgreSQL desechable para las pruebas: la misma imagen que producción,
// con la base del portal creada por el mismo script (infra/vps/portal-db.sql).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const IMAGE = process.env.TEST_PG_IMAGE ?? 'openremote/postgresql:latest-slim';
const PASSWORD = 'clave-de-prueba';
const DB_SQL = fileURLToPath(new URL('../../../infra/vps/portal-db.sql', import.meta.url));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const docker = (args, options = {}) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], ...options });

async function connects(url) {
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 2000 });
  try {
    await client.connect();
    await client.query('SELECT 1');
    return true;
  } catch {
    return false;
  } finally {
    await client.end().catch(() => {});
  }
}

// `port`: uno fijo en esta PC (si no, uno libre cualquiera)
export async function startPostgres(name = `ppc-portal-test-${process.pid}`, { port: fixed } = {}) {
  docker(['run', '-d', '--rm', '--name', name, '-p', `127.0.0.1:${fixed ?? ''}:5432`, IMAGE]);
  const stop = () => {
    try {
      docker(['rm', '-f', name]);
    } catch { /* ya no está */ }
  };
  try {
    const port = docker(['port', name, '5432/tcp']).trim().split(':').pop();
    // Al crearse, el servidor arranca, se configura y vuelve a arrancar: se
    // espera a que conteste dos veces seguidas
    let ready = 0;
    for (let i = 0; i < 120 && ready < 2; i += 1) {
      try {
        docker(['exec', name, 'psql', '-U', 'postgres', '-Atc', 'SELECT 1']);
        ready += 1;
      } catch {
        ready = 0;
      }
      await sleep(500);
    }
    if (ready < 2) throw new Error('El PostgreSQL de prueba no arrancó');
    docker(['exec', '-i', name, 'psql', '-q', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-v', `pw=${PASSWORD}`], { input: readFileSync(DB_SQL) });
    // Dos veces: el script se puede correr de nuevo sin romper nada
    docker(['exec', '-i', name, 'psql', '-q', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-v', `pw=${PASSWORD}`], { input: readFileSync(DB_SQL) });
    const url = `postgres://ppc_portal:${PASSWORD}@127.0.0.1:${port}/ppc_portal`;
    for (let i = 0; i < 40; i += 1) {
      if (await connects(url)) return { url, name, stop };
      await sleep(500);
    }
    throw new Error('No pude entrar a la base de prueba con el usuario del portal');
  } catch (err) {
    stop();
    throw err;
  }
}
