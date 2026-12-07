// Pruebas del servidor del portal contra un PostgreSQL de verdad.  npm run test:db
//
// Levanta uno desechable en Docker y lo borra al terminar. Con
// TEST_DATABASE_URL usa esa base (¡la vacía!) en vez de levantar una.
// Para las pruebas del correo levanta además un servidor de correo de prueba
// (Mailpit), que no le manda nada a nadie.
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startMailpit } from './mailpit.mjs';
import { startPostgres } from './postgres.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const wanted = process.argv.slice(2);
const files = readdirSync(here).filter((f) => f.endsWith('.test.mjs') && (wanted.length === 0 || wanted.some((w) => f.includes(w))))
  .map((f) => join(here, f));

let server = null;
let url = process.env.TEST_DATABASE_URL;
if (!url) {
  server = await startPostgres();
  url = server.url;
}
// El correo de prueba, sólo si alguna de las pruebas pedidas lo usa
let mail = null;
if (files.some((f) => f.includes('correo'))) mail = await startMailpit().catch((err) => { server?.stop(); throw err; });
process.on('exit', () => {
  server?.stop();
  mail?.stop();
});
process.on('SIGINT', () => process.exit(130));

const { status } = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--test', '--test-concurrency=1', ...files], {
  stdio: 'inherit',
  env: { ...process.env, TEST_DATABASE_URL: url, ...(mail ? { TEST_MAIL_SMTP_PORT: String(mail.smtpPort), TEST_MAIL_API: mail.api } : {}) },
});
process.exit(status ?? 1);
