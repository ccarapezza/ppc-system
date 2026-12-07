// Un servidor de correo de prueba (Mailpit) en Docker: recibe por SMTP sin
// cifrar ni clave y deja leer lo que llegó por HTTP. No manda nada a nadie.
import { execFileSync } from 'node:child_process';

const IMAGE = process.env.TEST_MAIL_IMAGE ?? 'axllent/mailpit:latest';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const docker = (args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });

// Para leer un Mailpit que ya está andando
export function mailbox(api) {
  const get = async (path) => {
    const res = await fetch(`${api}${path}`);
    if (!res.ok) throw new Error(`Mailpit ${path}: HTTP ${res.status}`);
    return res.json();
  };
  return {
    api,
    // Los correos que llegaron, del más nuevo al más viejo, enteros
    async messages() {
      const { messages = [] } = await get('/api/v1/messages');
      return Promise.all(messages.map((m) => get(`/api/v1/message/${m.ID}`)));
    },
    // Espera a que haya `count` correos y los devuelve
    async waitFor(count, ms = 10000) {
      const end = Date.now() + ms;
      for (;;) {
        const all = await this.messages();
        if (all.length >= count || Date.now() > end) return all;
        await sleep(200);
      }
    },
    async clear() {
      await fetch(`${api}/api/v1/messages`, { method: 'DELETE' });
    },
  };
}

export async function startMailpit(name = `ppc-portal-mail-${process.pid}`) {
  docker(['run', '-d', '--rm', '--name', name, '-p', '127.0.0.1::1025', '-p', '127.0.0.1::8025', IMAGE]);
  const stop = () => {
    try {
      docker(['rm', '-f', name]);
    } catch { /* ya no está */ }
  };
  try {
    const portOf = (inside) => Number(docker(['port', name, `${inside}/tcp`]).trim().split('\n')[0].split(':').pop());
    const smtpPort = portOf(1025);
    const api = `http://127.0.0.1:${portOf(8025)}`;
    for (let i = 0; i < 60; i += 1) {
      try {
        if ((await fetch(`${api}/api/v1/messages`)).ok) return { ...mailbox(api), smtpPort, name, stop };
      } catch { /* todavía no escucha */ }
      await sleep(250);
    }
    throw new Error('El servidor de correo de prueba no arrancó');
  } catch (err) {
    stop();
    throw err;
  }
}
