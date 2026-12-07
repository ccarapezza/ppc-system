// Corre las pruebas del portal en un navegador, contra un Keycloak y una nube
// simulados. No toca ningún servidor de verdad.
//
//   PLAYWRIGHT=/ruta/a/node_modules/playwright node e2e/correr.mjs [sesion] [confirmacion] ...
//
// Sin nombres corre todas. Levanta su propio portal (next dev) en el puerto
// 3199; con PORTAL_URL usa uno que ya esté corriendo con las mismas variables.
// Playwright no es dependencia del portal: se le pasa la ruta de una
// instalación cualquiera (con Chromium descargado).
//
// Con COMPILADO=1 levanta la compilación de producción (el mismo servidor que
// va en la imagen) en vez de `next dev`. Hay que hacerla antes, con las
// direcciones del mundo simulado:
//
//   NEXT_OUTPUT=standalone NEXT_PUBLIC_OIDC_AUTHORITY=http://localhost:4455/auth/realms/ppc \
//     NEXT_PUBLIC_OR_API_URL=http://localhost:4455/api/ppc NEXT_PUBLIC_OIDC_CLIENT_ID=ppc-portal npx next build
//   cp -r .next/static .next/standalone/.next/ && cp -r public .next/standalone/
//
// Casi todas contestan desde el propio navegador (e2e/lib/mundo.mjs). La de
// grupos pasa por las rutas reales del servidor del portal: para ella se
// levantan un Keycloak y un OpenRemote simulados y un PostgreSQL desechable
// en Docker (e2e/lib/servidores.mjs). La de correo corre aparte, después de
// las demás, con otro portal: el mismo, pero configurado para mandar las
// invitaciones a un servidor de correo de prueba (Mailpit, también en Docker).
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { IDP, OR_API, CLIENT_ID, sleep } from './lib/mundo.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const SUITES = ['sesion', 'confirmacion', 'historial', 'grupos', 'correo'];
// Las que necesitan los servidores simulados y la base
const WITH_SERVERS = ['grupos', 'correo'];
// Las que necesitan el portal con el correo configurado
const WITH_MAIL = ['correo'];
const wanted = process.argv.slice(2).length ? process.argv.slice(2) : SUITES;
const port = process.env.PUERTO ?? '3199';
const base = process.env.PORTAL_URL ?? `http://localhost:${port}`;
const out = process.env.SALIDA ?? join(root, 'e2e', 'salida');
mkdirSync(out, { recursive: true });

let chromium;
try {
  ({ chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright'));
} catch {
  console.error('No encuentro Playwright. Pasá su ruta: PLAYWRIGHT=/ruta/a/node_modules/playwright');
  process.exit(2);
}

let server;
let servers = null;
// Lo que dice el servidor del portal, para mirarlo cuando algo falla
let log = '';
async function startPortal() {
  if (process.env.PORTAL_URL) return;
  log = '';
  const built = process.env.COMPILADO === '1';
  const [command, args, cwd] = built
    ? [process.execPath, ['server.js'], join(root, '.next', 'standalone')]
    : [join(root, 'node_modules', '.bin', 'next'), ['dev', '-p', port], root];
  server = spawn(command, args, {
    cwd,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      // Sin los servidores simulados el portal arranca sin base, como siempre
      DATABASE_URL: '',
      ...(servers?.env ?? {}),
      NEXT_PUBLIC_OIDC_AUTHORITY: IDP,
      NEXT_PUBLIC_OR_API_URL: OR_API,
      NEXT_PUBLIC_OIDC_CLIENT_ID: CLIENT_ID,
      NEXT_TELEMETRY_DISABLED: '1',
      ...(built ? { NODE_ENV: 'production', PORT: port, HOSTNAME: 'localhost' } : {}),
    },
  });
  server.stdout.on('data', (d) => { log += d; });
  server.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 120; i += 1) {
    if (server.exitCode !== null) throw new Error(`El portal no arrancó:\n${log.slice(-1500)}`);
    try {
      const res = await fetch(`${base}/`);
      if (res.ok) return;
    } catch { /* todavía no escucha */ }
    await sleep(1000);
  }
  throw new Error(`El portal no respondió en 2 minutos:\n${log.slice(-1500)}`);
}

function stopPortal() {
  if (!server || server.exitCode !== null) return;
  try {
    process.kill(-server.pid, 'SIGTERM');
  } catch { /* ya terminó */ }
}
// Para levantar otro en el mismo puerto: espera a que éste lo suelte
async function portalGone() {
  for (let i = 0; i < 60; i += 1) {
    try {
      await fetch(`${base}/`, { signal: AbortSignal.timeout(2000) });
    } catch {
      return;
    }
    await sleep(500);
  }
  throw new Error('El portal de la tanda anterior no terminó');
}
process.on('exit', () => {
  stopPortal();
  // Si la corrida se corta, que no quede la base de prueba andando
  servers?.stopNow();
});
process.on('SIGINT', () => process.exit(130));

let failed = 0;
try {
  for (const name of wanted) {
    if (!SUITES.includes(name)) throw new Error(`No existe la prueba "${name}" (hay: ${SUITES.join(', ')})`);
  }
  if (process.env.PORTAL_URL && wanted.some((name) => WITH_SERVERS.includes(name))) {
    throw new Error(`Con PORTAL_URL no se puede correr: ${WITH_SERVERS.join(', ')} (necesitan levantar su propio portal)`);
  }
  // Dos tandas, cada una con su portal: sin correo y con correo
  const rounds = [false, true]
    .map((mail) => ({ mail, names: wanted.filter((name) => WITH_MAIL.includes(name) === mail) }))
    .filter((round) => round.names.length > 0);
  const browser = await chromium.launch();
  for (const [index, round] of rounds.entries()) {
    if (index > 0) {
      stopPortal();
      await portalGone();
      await servers?.stop().catch(() => undefined);
      servers = null;
    }
    if (round.names.some((name) => WITH_SERVERS.includes(name))) {
      servers = await (await import('./lib/servidores.mjs')).startServers({ mail: round.mail, portalUrl: base });
    }
    await startPortal();
    for (const name of round.names) {
      const { default: run } = await import(`./${name}.mjs`);
      const { passed, total } = await run({ browser, base, out, servers, portalLog: () => log });
      console.log(`\n${name}: ${passed} de ${total}`);
      failed += total - passed;
    }
  }
  await browser.close();
} catch (err) {
  console.error(err);
  failed += 1;
}
stopPortal();
await servers?.stop().catch(() => undefined);
if (failed && process.env.VER_PORTAL) console.error(`\n── Servidor del portal ──\n${log.slice(-6000)}`);
process.exit(failed ? 1 : 0);
