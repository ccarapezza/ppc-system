// Base del portal para desarrollar en esta PC.  npm run db:local
//
// Un PostgreSQL en Docker (el mismo de las pruebas), sólo en 127.0.0.1. Es
// descartable: al borrarlo se pierden los grupos, y el portal vuelve a armar
// uno por cuenta con las placas vinculadas en OpenRemote.
import { execFileSync } from 'node:child_process';
import { startPostgres } from './postgres.mjs';

const NAME = 'ppc-portal-db';
const PORT = 55432;
let running = false;
try {
  running = execFileSync('docker', ['inspect', '-f', '{{.State.Running}}', NAME], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() === 'true';
} catch { /* no existe */ }
const url = running
  ? `postgres://ppc_portal:clave-de-prueba@127.0.0.1:${PORT}/ppc_portal`
  : (await startPostgres(NAME, { port: PORT })).url;
console.log(`${running ? 'Ya estaba levantada' : 'Base lista'}. En .env.local:\n\n  DATABASE_URL=${url}\n\nBorrarla: docker rm -f ${NAME}`);
