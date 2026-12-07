// Lo que comparten las pruebas de grupos y de correo: cómo se encuentra cada
// cosa en la pantalla, y las herramientas para armar un escenario (cuentas,
// placas, navegadores) contra los servidores de e2e/lib/servidores.mjs.
import { reporter, until } from './mundo.mjs';

export const MOBILE = { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, locale: 'es-AR' };
export const DESKTOP = { viewport: { width: 1280, height: 860 }, locale: 'es-AR' };
export const LOAD = 90000;

let serial = 0;
// Un email que no se repite entre escenarios ni entre corridas
export const mail = (name) => `${name.toLowerCase()}.${process.pid}.${(serial += 1)}@ejemplo.test`;
// Códigos de vinculación válidos (sin I, O, 0 ni 1), uno por placa
const CODES = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
let codeSerial = 0;
export const nextCode = () => {
  codeSerial += 1;
  return `${CODES[codeSerial % 24]}${CODES[Math.floor(codeSerial / 24) % 24]}${CODES[(codeSerial * 7) % 24]}234`.slice(0, 6);
};

export const path = (page) => {
  const url = new URL(page.url());
  return url.pathname + url.search + url.hash;
};
export const text = async (locator) => (await locator.innerText()).replace(/\s+/g, ' ').trim();
export const panel = (page) => page.locator('[aria-labelledby="group-title"]');
export const section = (scope, title) => scope.locator('section', { has: scope.page().getByRole('heading', { name: title }) });
export const card = (page, board) => page.locator('article', { has: page.getByRole('heading', { name: board.name, exact: true }) });
export const groupSection = (page, name) => page.locator('section', { has: page.getByRole('heading', { name, exact: true, level: 2 }) });
export const toast = (page) => page.locator('.toast');
export const confirm = async (page, label) => {
  const dialog = page.locator('dialog[open]');
  await dialog.getByRole('button', { name: label, exact: true }).click();
  await dialog.waitFor({ state: 'detached', timeout: 10000 });
};

export function groupTools({ browser, base, servers }) {
  const { keycloak, cloud } = servers;

  // Pedido al servidor del portal con la sesión de esa cuenta, sin navegador
  async function api(account, method, route, body) {
    const res = await fetch(`${base}${route}`, {
      method,
      headers: { Authorization: `Bearer ${await keycloak.token(account)}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  }
  // Una cuenta con un grupo y una placa ya vinculada
  async function ownerWithBoard(name) {
    const account = keycloak.addAccount({ email: mail(name), givenName: name });
    const board = cloud.addBoard({ name: `Riego de ${name}`, code: nextCode() });
    const linked = await api(account, 'POST', '/api/devices/link', { code: board.code });
    if (linked.status !== 200) throw new Error(`No se pudo vincular la placa de ${name}: ${linked.status} ${JSON.stringify(linked.data)}`);
    return { account, board, groupId: linked.data.groupId };
  }
  async function inviteByApi(owner, groupId, email) {
    const issued = await api(owner, 'POST', `/api/groups/${groupId}/invitations`, { email, role: 'member' });
    if (issued.status !== 201) throw new Error(`No se pudo invitar a ${email}: ${issued.status} ${JSON.stringify(issued.data)}`);
    return issued.data;
  }
  async function joinByApi(owner, groupId, account) {
    const { token } = await inviteByApi(owner, groupId, account.email);
    const joined = await api(account, 'POST', '/api/invitations/accept', { token });
    if (joined.status !== 200) throw new Error(`No se pudo sumar a ${account.email}: ${joined.status} ${JSON.stringify(joined.data)}`);
  }
  // Escribir en una placa con la sesión de esa cuenta, directo en la nube
  async function cloudWrite(account, board) {
    const res = await fetch(`${servers.base}/api/ppc/asset/${board.id}/attribute/output0`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${await keycloak.token(account)}`, 'Content-Type': 'application/json' },
      body: 'true',
    });
    return res.status;
  }

  async function open(title, body) {
    const report = reporter(title);
    const contexts = [];
    const errors = [];
    // Un navegador limpio (otra persona, otro aparato)
    const browserFor = async (options = MOBILE) => {
      const context = await browser.newContext(options);
      await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base }).catch(() => undefined);
      contexts.push(context);
      const page = await context.newPage();
      page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
      return page;
    };
    try {
      await body({ check: report.check, browserFor });
    } catch (err) {
      report.check('el escenario terminó sin romperse', false, String(err).slice(0, 400));
    }
    report.check('sin errores de JavaScript en las páginas', errors.length === 0, errors.join(' | '));
    for (const context of contexts) await context.close();
    return report;
  }

  // Ingresa con esa cuenta: /devices sin sesión lleva al ingreso, y vuelve
  async function signIn(page, account) {
    await page.goto(`${base}/devices`, { waitUntil: 'domcontentloaded', timeout: LOAD });
    await page.locator('input[name=email]').waitFor({ timeout: LOAD });
    await page.locator('input[name=email]').fill(account.email);
    await page.getByRole('button', { name: 'Entrar' }).click();
    await page.getByRole('heading', { name: 'Mis placas' }).waitFor({ timeout: LOAD });
    await page.getByText('Conectado a la nube').waitFor({ timeout: LOAD });
  }
  // Invita desde el panel del grupo (ya abierto) y devuelve el link que se muestra
  async function inviteFromPanel(page, email) {
    await panel(page).locator('#invite-email').fill(email);
    await panel(page).getByRole('button', { name: 'Invitar', exact: true }).click();
    const box = panel(page).getByTestId('link-invitacion');
    await box.getByText(`Invitación lista para ${email}`).waitFor({ timeout: 15000 });
    return page.locator('#invitation-link').inputValue();
  }
  const seesBoard = (page, board, timeout = 12000) => until(async () => (await card(page, board).count()) === 1, timeout);
  const losesBoard = (page, board, timeout = 12000) => until(async () => (await card(page, board).count()) === 0, timeout);

  return { api, ownerWithBoard, inviteByApi, joinByApi, cloudWrite, open, signIn, inviteFromPanel, seesBoard, losesBoard };
}
