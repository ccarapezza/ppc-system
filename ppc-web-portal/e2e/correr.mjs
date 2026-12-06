// Corre las pruebas del portal en un navegador, contra un Keycloak y una nube
// simulados (e2e/lib/mundo.mjs). No toca ningún servidor.
//
//   PLAYWRIGHT=/ruta/a/node_modules/playwright node e2e/correr.mjs [sesion] [confirmacion] ...
//
// Sin nombres corre todas. Levanta su propio portal (next dev) en el puerto
// 3199; con PORTAL_URL usa uno que ya esté corriendo con las mismas variables.
// Playwright no es dependencia del portal: se le pasa la ruta de una
// instalación cualquiera (con Chromium descargado).
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { IDP, OR_API, CLIENT_ID, sleep } from './lib/mundo.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const SUITES = ['sesion', 'confirmacion', 'historial'];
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
async function startPortal() {
  if (process.env.PORTAL_URL) return;
  server = spawn(join(root, 'node_modules', '.bin', 'next'), ['dev', '-p', port], {
    cwd: root,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      NEXT_PUBLIC_OIDC_AUTHORITY: IDP,
      NEXT_PUBLIC_OR_API_URL: OR_API,
      NEXT_PUBLIC_OIDC_CLIENT_ID: CLIENT_ID,
      NEXT_TELEMETRY_DISABLED: '1',
    },
  });
  let log = '';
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
process.on('exit', stopPortal);
process.on('SIGINT', () => process.exit(130));

let failed = 0;
try {
  await startPortal();
  const browser = await chromium.launch();
  for (const name of wanted) {
    if (!SUITES.includes(name)) throw new Error(`No existe la prueba "${name}" (hay: ${SUITES.join(', ')})`);
    const { default: run } = await import(`./${name}.mjs`);
    const { passed, total } = await run({ browser, base, out });
    console.log(`\n${name}: ${passed} de ${total}`);
    failed += total - passed;
  }
  await browser.close();
} catch (err) {
  console.error(err);
  failed += 1;
}
stopPortal();
process.exit(failed ? 1 : 0);
