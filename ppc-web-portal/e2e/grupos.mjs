// Grupos e invitaciones, de punta a punta: el navegador habla con las rutas
// reales del servidor del portal, y éste con un Keycloak, un OpenRemote y una
// base de verdad (e2e/lib/servidores.mjs). Cada escenario tiene sus propias
// cuentas y placas; corren de a uno, porque comparten esos servidores.
import { join } from 'node:path';
import { reporter, sleep, until } from './lib/mundo.mjs';

const MOBILE = { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, locale: 'es-AR' };
const DESKTOP = { viewport: { width: 1280, height: 860 }, locale: 'es-AR' };
const LOAD = 90000;

let serial = 0;
// Un email que no se repite entre escenarios ni entre corridas
const mail = (name) => `${name.toLowerCase()}.${process.pid}.${(serial += 1)}@ejemplo.test`;
// Códigos de vinculación válidos (sin I, O, 0 ni 1), uno por placa
const CODES = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
let codeSerial = 0;
const nextCode = () => {
  codeSerial += 1;
  return `${CODES[codeSerial % 24]}${CODES[Math.floor(codeSerial / 24) % 24]}${CODES[(codeSerial * 7) % 24]}234`.slice(0, 6);
};

const path = (page) => {
  const url = new URL(page.url());
  return url.pathname + url.search + url.hash;
};
const text = async (locator) => (await locator.innerText()).replace(/\s+/g, ' ').trim();
const panel = (page) => page.locator('[aria-labelledby="group-title"]');
const section = (scope, title) => scope.locator('section', { has: scope.page().getByRole('heading', { name: title }) });
const card = (page, board) => page.locator('article', { has: page.getByRole('heading', { name: board.name, exact: true }) });
const groupSection = (page, name) => page.locator('section', { has: page.getByRole('heading', { name, exact: true, level: 2 }) });
const toast = (page) => page.locator('.toast');
const confirm = async (page, label) => {
  const dialog = page.locator('dialog[open]');
  await dialog.getByRole('button', { name: label, exact: true }).click();
  await dialog.waitFor({ state: 'detached', timeout: 10000 });
};

export default async function run({ browser, base, out, servers }) {
  const { keycloak, cloud } = servers;
  const shot = (page, name) => page.screenshot({ path: join(out, `grupos-${name}.png`), fullPage: true });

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

  const reports = [];

  // 1 ──────────────────────────────────────────────────────────────────────
  reports.push(await open('Una dueña invita a un email sin cuenta: se registra desde el link, se une y ve las placas', async ({ check, browserFor }) => {
    const ana = keycloak.addAccount({ email: mail('ana'), givenName: 'Ana' });
    const board = cloud.addBoard({ name: 'Riego del indoor', code: nextCode() });
    const betoEmail = mail('beto');

    const owner = await browserFor(DESKTOP);
    await signIn(owner, ana);
    check('sin placas, «Mis placas» invita a vincular la primera', await owner.getByText('Todavía no vinculaste ninguna placa').isVisible());
    await owner.getByRole('button', { name: 'Vincular placa' }).first().click();
    await owner.locator('#link-code').fill(board.code);
    await owner.getByRole('button', { name: 'Vincular', exact: true }).click();
    await toast(owner).getByText(`Placa "${board.name}" vinculada`).waitFor({ timeout: 15000 });
    check('la placa vinculada aparece', await seesBoard(owner, board));
    check('en la nube quedó vinculada sólo a la dueña', cloud.owners(board.id).join() === ana.sub, cloud.owners(board.id).join());
    check('con un solo grupo y una sola persona no hay encabezados de grupo', (await owner.getByRole('heading', { level: 2 }).count()) === 0);

    // Invitar
    await owner.getByRole('button', { name: 'Invitar', exact: true }).click();
    await panel(owner).waitFor({ timeout: 10000 });
    check('«Invitar» abre el grupo, que se llama «Placas de Ana»', (await text(panel(owner).locator('#group-title'))) === 'Placas de Ana');
    check('el grupo abierto va en la dirección', /^\/devices\?grupo=[0-9a-f-]{36}$/.test(path(owner)), path(owner));
    check('el cursor queda en el email a invitar', await owner.evaluate(() => document.activeElement?.id === 'invite-email'));
    check('se invita como miembro: no se elige rol, y dice cómo pasar a dueño después',
      (await panel(owner).locator('#invite-role').count()) === 0
      && (await text(section(panel(owner), 'Invitar a alguien'))).includes('Entra como Miembro')
      && (await text(section(panel(owner), 'Invitar a alguien'))).includes('la podés pasar a Dueño'));
    const link = await inviteFromPanel(owner, betoEmail);
    const token = link.split('#')[1] ?? '';
    check('el link es de este portal y lleva el token después del #', link.startsWith(`${base}/invitacion#`) && /^[A-Za-z0-9_-]{43}$/.test(token), link.replace(token, '…'));
    check('sin correo configurado, dice que hay que mandar el link, y que es personal',
      await panel(owner).getByText(`Copiá el link y mandáselo a ${betoEmail} en un mensaje privado.`).isVisible()
      && await panel(owner).getByText('Es personal: si lo ve alguien más, podría entrar al grupo en su lugar.').isVisible());
    await panel(owner).getByRole('button', { name: 'Copiar link' }).click();
    await panel(owner).getByRole('button', { name: 'Copiado' }).waitFor({ timeout: 5000 });
    check('«Copiar link» lo deja en el portapapeles', (await owner.evaluate(() => navigator.clipboard.readText())) === link);
    const pending = section(panel(owner), 'Invitar a alguien');
    check('la invitación queda entre las pendientes, con «Link nuevo» y «Anular»',
      (await pending.getByText(betoEmail, { exact: true }).count()) === 1
      && await pending.getByRole('button', { name: 'Link nuevo' }).isVisible()
      && await pending.getByRole('button', { name: 'Anular' }).isVisible());
    const stored = await servers.sql('SELECT token_hash FROM invitations WHERE email = $1', [betoEmail]);
    check('la base guarda la huella del token, no el token', stored.length === 1 && stored[0].token_hash !== token && /^[0-9a-f]{64}$/.test(stored[0].token_hash));
    await shot(owner, 'panel-escritorio');

    // La persona invitada, en su celular y sin cuenta
    const guest = await browserFor(MOBILE);
    await guest.goto(link, { waitUntil: 'domcontentloaded', timeout: LOAD });
    await guest.getByRole('heading', { name: 'Placas de Ana' }).waitFor({ timeout: LOAD });
    const invitation = await text(guest.locator('article'));
    check('el link muestra quién invita, a qué grupo y con qué rol',
      invitation.includes('Ana Prueba te invitó a sumarte') && invitation.includes('Miembro.') && invitation.includes(betoEmail), invitation.slice(0, 200));
    check('el token ya no está en la dirección', path(guest) === '/invitacion', path(guest));
    check('abrir el link no acepta nada', (await servers.sql("SELECT status FROM invitations WHERE email = $1", [betoEmail]))[0].status === 'pending');
    check('sin sesión ofrece crear la cuenta o ingresar',
      await guest.getByRole('button', { name: 'Crear cuenta' }).last().isVisible() && await guest.getByRole('button', { name: 'Ya tengo cuenta' }).isVisible());
    await shot(guest, 'invitacion-celular');

    await guest.locator('article').getByRole('button', { name: 'Crear cuenta' }).click();
    await guest.locator('input[name=nombre]').waitFor({ timeout: LOAD });
    const asked = keycloak.authorizeCalls.at(-1);
    check('se abre el registro de Keycloak, con el email cargado',
      asked.prompt === 'create' && asked.loginHint === betoEmail && (await guest.locator('input[name=email]').inputValue()) === betoEmail, JSON.stringify(asked));
    await guest.locator('input[name=nombre]').fill('Beto');
    await guest.getByRole('button', { name: 'Registrarme' }).click();
    await guest.getByRole('button', { name: 'Unirme al grupo' }).waitFor({ timeout: LOAD });
    check('después de registrarse vuelve a la invitación, no a «Mis placas»', path(guest) === '/invitacion', path(guest));
    const beto = keycloak.account(betoEmail);
    check('registrarse tampoco acepta', (await servers.sql('SELECT count(*)::int AS n FROM group_members WHERE user_id = $1', [beto.sub]))[0].n === 0);

    await guest.getByRole('button', { name: 'Unirme al grupo' }).click();
    await guest.getByRole('heading', { name: 'Ya sos parte de «Placas de Ana»' }).waitFor({ timeout: 15000 });
    check('en la nube quedó vinculado a la placa del grupo', cloud.linked(beto.sub, board.id));
    await guest.getByRole('link', { name: 'Ver las placas' }).click();
    await guest.getByRole('heading', { name: 'Mis placas' }).waitFor({ timeout: LOAD });
    check('ve la placa del grupo en «Mis placas»', await seesBoard(guest, board));
    const group = groupSection(guest, 'Placas de Ana');
    await group.waitFor({ timeout: 10000 });
    const heading = await text(group);
    check('el grupo figura con sus dos personas y su rol', heading.includes('2 personas') && heading.includes('1 placa') && heading.includes('Miembro'), heading.slice(0, 120));
    check('un miembro no puede invitar ni desvincular',
      (await guest.getByRole('button', { name: /Invitar/ }).count()) === 0 && (await card(guest, board).getByRole('button', { name: 'Desvincular' }).count()) === 0);
    check('pero abre la placa', await card(guest, board).getByRole('button', { name: 'Abrir' }).isVisible());
    check('y la nube le acepta una orden', (await cloudWrite(beto, board)) === 200);
    await shot(guest, 'lista-miembro-celular');

    await guest.getByRole('button', { name: 'Ver el grupo Placas de Ana' }).click();
    await section(panel(guest), 'Personas').getByText('Ana Prueba').waitFor({ timeout: 15000 });
    const people = await text(section(panel(guest), 'Personas'));
    check('ve quiénes están, sin sus emails', people.includes('Ana Prueba') && people.includes('Beto') && !people.includes('@'), people);
    check('no ve invitaciones ni puede renombrar',
      (await panel(guest).getByRole('heading', { name: 'Invitar a alguien' }).count()) === 0 && (await panel(guest).locator('#group-name').count()) === 0);
    check('puede salir del grupo', await panel(guest).getByRole('button', { name: 'Salir del grupo' }).isEnabled());
    await shot(guest, 'panel-miembro-celular');
    await panel(guest).getByRole('button', { name: 'Cerrar' }).click();

    // El link no sirve dos veces
    const other = await browserFor(MOBILE);
    await signIn(other, keycloak.addAccount({ email: mail('caro'), givenName: 'Caro' }));
    await other.goto(link, { waitUntil: 'domcontentloaded', timeout: LOAD });
    await other.getByRole('heading', { name: 'Esta invitación ya se usó' }).waitFor({ timeout: LOAD });
    check('a otra persona el mismo link le dice que ya se usó', true);
    await guest.goto(link, { waitUntil: 'domcontentloaded', timeout: LOAD });
    await guest.getByRole('heading', { name: 'Ya sos parte de «Placas de Ana»' }).waitFor({ timeout: LOAD });
    check('y a quien lo usó, que ya es parte del grupo', true);
    await guest.getByRole('link', { name: 'Ver las placas' }).click();
    check('vuelve a sus placas', await seesBoard(guest, board, 20000));

    // La dueña ve a la persona nueva, con su email, y la quita
    await owner.reload({ waitUntil: 'domcontentloaded' });
    await panel(owner).waitFor({ timeout: LOAD });
    const members = section(panel(owner), 'Personas');
    await members.getByText(betoEmail).waitFor({ timeout: 15000 });
    check('la dueña ve a la persona nueva con su email', true);
    check('la invitación usada ya no figura como pendiente', (await panel(owner).getByText('Invitaciones pendientes').count()) === 0);
    await shot(owner, 'panel-dos-personas');
    await members.getByRole('button', { name: 'Quitar' }).click();
    check('quitar pide confirmación', await owner.locator('dialog[open]').getByText('deja de ver y de manejar las placas').isVisible());
    const removedAt = Date.now();
    await confirm(owner, 'Quitar');
    await toast(owner).getByText('ya no está en el grupo').waitFor({ timeout: 10000 });
    check('al quitarla, deja de ver la placa en menos de 10 segundos', await losesBoard(guest, board, 10000), `${Date.now() - removedAt} ms`);
    check('la nube ya no la tiene vinculada', !cloud.linked(beto.sub, board.id) && cloud.owners(board.id).join() === ana.sub);
    check('y le niega una orden a esa placa', (await cloudWrite(beto, board)) === 403);
    check('a la dueña le queda su placa', await seesBoard(owner, board) && (await cloudWrite(ana, board)) === 200);
    await panel(owner).getByRole('button', { name: 'Cerrar' }).click();
    check('cerrar el grupo deja la lista', await until(() => path(owner) === '/devices', 5000), path(owner));
  }));

  // 2 ──────────────────────────────────────────────────────────────────────
  reports.push(await open('Con una cuenta de otro email no se une; con la suya ingresa y se une', async ({ check, browserFor }) => {
    const { account: dora, board, groupId } = await ownerWithBoard('Dora');
    const eva = keycloak.addAccount({ email: mail('eva'), givenName: 'Eva' });
    const fran = keycloak.addAccount({ email: mail('fran'), givenName: 'Fran' });
    const asOwner = await api(dora, 'POST', `/api/groups/${groupId}/invitations`, { email: eva.email, role: 'owner' });
    check('como dueña no se invita', asOwner.status === 400 && asOwner.data.code === 'owner_by_invitation', `${asOwner.status} ${asOwner.data.code}`);
    const { token } = await inviteByApi(dora, groupId, eva.email);
    const link = `${base}/invitacion#${token}`;

    const page = await browserFor(DESKTOP);
    await signIn(page, fran);
    await page.goto(link, { waitUntil: 'domcontentloaded', timeout: LOAD });
    await page.getByText('Entraste con otra cuenta').waitFor({ timeout: LOAD });
    const warning = await text(page.locator('article [role=alert]'));
    check('explica para quién es la invitación y con qué cuenta se entró', warning.includes(eva.email) && warning.includes(fran.email), warning);
    check('no ofrece unirse', (await page.getByRole('button', { name: 'Unirme al grupo' }).count()) === 0);
    const refused = await api(fran, 'POST', '/api/invitations/accept', { token });
    check('y el servidor tampoco lo deja', refused.status === 403 && refused.data.code === 'other_account', `${refused.status} ${refused.data.code}`);
    check('no quedó en el grupo ni vinculado', !cloud.linked(fran.sub, board.id));
    await shot(page, 'otra-cuenta');

    await page.getByRole('button', { name: 'Salir y entrar con otra cuenta' }).click();
    await page.getByRole('button', { name: 'Ya tengo cuenta' }).waitFor({ timeout: LOAD });
    check('al salir vuelve a la invitación, sin sesión', path(page) === '/invitacion', path(page));
    await page.getByRole('button', { name: 'Ya tengo cuenta' }).click();
    await page.locator('input[name=email]').waitFor({ timeout: LOAD });
    const asked = keycloak.authorizeCalls.at(-1);
    check('el ingreso de Keycloak llega con el email invitado', asked.prompt !== 'create' && asked.loginHint === eva.email
      && (await page.locator('input[name=email]').inputValue()) === eva.email, JSON.stringify(asked));
    await page.getByRole('button', { name: 'Entrar' }).click();
    await page.getByRole('button', { name: 'Unirme al grupo' }).waitFor({ timeout: LOAD });
    check('con la cuenta invitada vuelve a la invitación y puede unirse', path(page) === '/invitacion', path(page));
    check('la invitación dice que entra como miembro', (await text(page.locator('article'))).includes('Miembro.'));
    await shot(page, 'invitacion-escritorio');
    await page.getByRole('button', { name: 'Unirme al grupo' }).click();
    await page.getByRole('heading', { name: 'Ya sos parte de «Placas de Dora»' }).waitFor({ timeout: 15000 });
    await page.getByRole('link', { name: 'Ver las placas' }).click();
    check('ve la placa del grupo', await seesBoard(page, board, 20000));
    check('el link ya usado no queda guardado en la pestaña', (await page.evaluate(() => window.sessionStorage.getItem('ppc.invitacion'))) === null);
    // Dora la pasa a dueña, ya dentro del grupo
    const promoted = await api(dora, 'PATCH', `/api/groups/${groupId}/members/${eva.sub}`, { role: 'owner' });
    await page.reload({ waitUntil: 'domcontentloaded' });
    check('pasada a dueña, puede invitar y desvincular', promoted.status === 200
      && await until(async () => await groupSection(page, 'Placas de Dora').getByRole('button', { name: 'Invitar a Placas de Dora' }).isVisible()
        && await card(page, board).getByRole('button', { name: 'Desvincular' }).isVisible(), 20000));
    await shot(page, 'lista-escritorio');
  }));

  // 3 ──────────────────────────────────────────────────────────────────────
  reports.push(await open('El link no sirve anulado, ni después de un reenvío, ni vencido', async ({ check, browserFor }) => {
    const { account: gabi, groupId } = await ownerWithBoard('Gabi');
    const invited = mail('hugo');
    const owner = await browserFor(MOBILE);
    await signIn(owner, gabi);
    await owner.goto(`${base}/devices?grupo=${groupId}`, { waitUntil: 'domcontentloaded', timeout: LOAD });
    await panel(owner).locator('#invite-email').waitFor({ timeout: LOAD });
    check('el grupo se abre entrando directo a su dirección', (await text(panel(owner).locator('#group-title'))) === 'Placas de Gabi');

    await panel(owner).locator('#invite-email').fill('no es un email');
    await panel(owner).getByRole('button', { name: 'Invitar', exact: true }).click();
    await panel(owner).locator('#invite-error').waitFor({ timeout: 10000 });
    check('un email mal escrito se avisa y no invita', (await text(panel(owner).locator('#invite-error'))).includes('no parece una dirección válida'));

    const first = await inviteFromPanel(owner, invited);
    await shot(owner, 'panel-celular');
    const guest = await browserFor(MOBILE);
    const opens = async (link, heading) => {
      await guest.goto(`${base}/`, { waitUntil: 'domcontentloaded', timeout: LOAD });
      await guest.goto(link, { waitUntil: 'domcontentloaded', timeout: LOAD });
      return until(async () => (await guest.getByRole('heading', { name: heading }).count()) === 1, LOAD);
    };
    check('recién hecha, la invitación se ve', await opens(first, 'Placas de Gabi'));

    await section(panel(owner), 'Invitar a alguien').getByRole('button', { name: 'Anular' }).click();
    check('al anularla sale de las pendientes y el link se oculta',
      await until(async () => (await panel(owner).getByText('Invitaciones pendientes').count()) === 0
        && (await panel(owner).getByTestId('link-invitacion').count()) === 0, 10000));
    check('anulada: el link dice que no existe o ya no sirve', await opens(first, 'Esta invitación no existe o ya no sirve'));
    check('y el link que ya no sirve no queda guardado en la pestaña', (await guest.evaluate(() => window.sessionStorage.getItem('ppc.invitacion'))) === null);
    await shot(guest, 'invitacion-anulada');

    const second = await inviteFromPanel(owner, invited);
    await section(panel(owner), 'Invitar a alguien').getByRole('button', { name: 'Link nuevo' }).click();
    check('«Link nuevo» muestra otro link', await until(async () => {
      const shown = await owner.locator('#invitation-link').inputValue().catch(() => second);
      return shown !== second && shown.startsWith(`${base}/invitacion#`);
    }, 10000));
    const third = await owner.locator('#invitation-link').inputValue();
    check('sigue habiendo una sola pendiente para ese email', (await section(panel(owner), 'Invitar a alguien').getByText(invited, { exact: true }).count()) === 1);
    check('después del reenvío el link anterior no sirve', await opens(second, 'Esta invitación no existe o ya no sirve'));
    check('y el nuevo sí', await opens(third, 'Placas de Gabi'));

    await servers.sql("UPDATE invitations SET expires_at = now() - interval '1 day' WHERE email = $1 AND status = 'pending'", [invited]);
    check('vencida: lo dice', await opens(third, 'Esta invitación venció'));
    const expired = await text(guest.locator('main'));
    check('con la fecha y a quién pedirle otra', /Venció el \d+ de \w+\. Pedile a Gabi Prueba que te mande otra\./.test(expired), expired);
    await shot(guest, 'invitacion-vencida');
    await owner.reload({ waitUntil: 'domcontentloaded' });
    await panel(owner).getByText(/venció el/).waitFor({ timeout: LOAD });
    check('la dueña la ve marcada como vencida, y puede mandar otra', await section(panel(owner), 'Invitar a alguien').getByRole('button', { name: 'Link nuevo' }).isEnabled());

    const blank = await browserFor(MOBILE);
    await blank.goto(`${base}/invitacion`, { waitUntil: 'domcontentloaded', timeout: LOAD });
    await blank.getByRole('heading', { name: 'Falta el link de la invitación' }).waitFor({ timeout: LOAD });
    check('sin el link completo, lo explica', true);
    await blank.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
    await blank.goto(`${base}/invitacion#${'A'.repeat(43)}`, { waitUntil: 'domcontentloaded', timeout: LOAD });
    await blank.getByRole('heading', { name: 'Esta invitación no existe o ya no sirve' }).waitFor({ timeout: LOAD });
    check('un link inventado no dice nada del sistema', true);
  }));

  // 4 ──────────────────────────────────────────────────────────────────────
  reports.push(await open('El último dueño no puede salir; con otro dueño sí, y un miembro sale cuando quiere', async ({ check, browserFor }) => {
    const { account: irma, board, groupId } = await ownerWithBoard('Irma');
    const juan = keycloak.addAccount({ email: mail('juan'), givenName: 'Juan' });
    const lola = keycloak.addAccount({ email: mail('lola'), givenName: 'Lola' });
    await joinByApi(irma, groupId, juan);
    await joinByApi(irma, groupId, lola);

    const owner = await browserFor(MOBILE);
    await signIn(owner, irma);
    await groupSection(owner, 'Placas de Irma').waitFor({ timeout: 15000 });
    check('con más de una persona, el grupo lleva encabezado', (await text(groupSection(owner, 'Placas de Irma'))).includes('3 personas'));
    await owner.getByRole('button', { name: 'Ver el grupo Placas de Irma' }).click();
    await section(panel(owner), 'Personas').getByText(juan.email).waitFor({ timeout: 15000 });
    check('explica por qué no puede salir', await panel(owner).getByText('Para salir, antes hacé dueña a otra persona').isVisible());
    await panel(owner).getByRole('button', { name: 'Salir del grupo' }).click();
    await confirm(owner, 'Salir del grupo');
    await section(panel(owner), 'El grupo').getByRole('alert').waitFor({ timeout: 10000 });
    check('el último dueño no sale: el servidor lo rechaza y lo explica',
      (await text(section(panel(owner), 'El grupo').getByRole('alert'))).includes('al menos un dueño'));
    const demote = await api(irma, 'PATCH', `/api/groups/${groupId}/members/${irma.sub}`, { role: 'member' });
    check('tampoco puede bajarse el rol', demote.status === 409 && demote.data.code === 'last_owner', `${demote.status} ${demote.data.code}`);

    // El miembro, mientras tanto, no puede tocar a nadie
    const refused = await api(juan, 'DELETE', `/api/groups/${groupId}/members/${lola.sub}`);
    check('un miembro no puede quitar a otra persona', refused.status === 403 && refused.data.code === 'owners_only', `${refused.status} ${refused.data.code}`);

    await panel(owner).locator(`[id="role-${juan.sub}"]`).selectOption('owner');
    check('hacer dueño a otro queda guardado', await until(async () =>
      (await servers.sql('SELECT role FROM group_members WHERE user_id = $1', [juan.sub]))[0].role === 'owner', 10000));
    check('y ya no hace falta la advertencia', await until(async () => (await panel(owner).getByText('Para salir, antes hacé dueña').count()) === 0, 10000));
    await panel(owner).getByRole('button', { name: 'Salir del grupo' }).click();
    await confirm(owner, 'Salir del grupo');
    await toast(owner).getByText('Saliste de «Placas de Irma»').waitFor({ timeout: 10000 });
    check('con otro dueño, sale: deja de ver la placa', await losesBoard(owner, board, 12000) && !cloud.linked(irma.sub, board.id));
    check('y queda como al principio, sin placas', await until(() => owner.getByText('Todavía no vinculaste ninguna placa').isVisible(), 12000));

    const member = await browserFor(MOBILE);
    await signIn(member, lola);
    check('la miembro sigue viendo la placa', await seesBoard(member, board, 15000));
    await member.getByRole('button', { name: 'Ver el grupo Placas de Irma' }).click();
    await section(panel(member), 'Personas').getByText('Juan Prueba').waitFor({ timeout: 15000 });
    await panel(member).getByRole('button', { name: 'Salir del grupo' }).click();
    check('salir pide confirmación', await member.locator('dialog[open]').getByText('Dejás de ver y de manejar las placas').isVisible());
    await confirm(member, 'Salir del grupo');
    check('una miembro sale cuando quiere', await losesBoard(member, board, 12000) && !cloud.linked(lola.sub, board.id));
    check('el grupo queda con quien es dueño ahora', cloud.owners(board.id).join() === juan.sub, cloud.owners(board.id).join());
  }));

  // 5 ──────────────────────────────────────────────────────────────────────
  reports.push(await open('Varios grupos: crear, elegir al vincular, mover, eliminar y desvincular', async ({ check, browserFor }) => {
    const { account: karla, board: first } = await ownerWithBoard('Karla');
    const leo = keycloak.addAccount({ email: mail('leo'), givenName: 'Leo' });
    const second = cloud.addBoard({ name: 'Ventilación', code: nextCode() });
    const page = await browserFor(DESKTOP);
    await signIn(page, karla);
    await page.getByRole('button', { name: 'Invitar', exact: true }).click();
    await panel(page).getByRole('button', { name: 'Crear otro grupo' }).click();
    await panel(page).locator('#new-group-name').fill('Carpa');
    await panel(page).getByRole('button', { name: 'Crear grupo' }).click();
    check('crear otro grupo lo abre', await until(async () => (await text(panel(page).locator('#group-title'))) === 'Carpa', 10000));
    check('un grupo sin placas no invita, y lo explica', await panel(page).getByText('Para invitar, el grupo tiene que tener al menos una placa').isVisible()
      && (await panel(page).locator('#invite-email').count()) === 0);
    const carpa = new URL(page.url()).searchParams.get('grupo');
    const noBoards = await api(karla, 'POST', `/api/groups/${carpa}/invitations`, { email: leo.email, role: 'member' });
    check('el servidor tampoco lo deja', noBoards.status === 409 && noBoards.data.code === 'no_boards', `${noBoards.status} ${noBoards.data.code}`);
    await panel(page).getByRole('button', { name: 'Cerrar' }).click();
    await groupSection(page, 'Carpa').waitFor({ timeout: 10000 });
    check('con dos grupos, cada uno lleva su encabezado',
      (await text(groupSection(page, 'Carpa'))).includes('Este grupo todavía no tiene placas')
      && (await groupSection(page, 'Placas de Karla').locator('article').count()) === 1);

    await page.getByRole('button', { name: 'Vincular placa' }).click();
    await page.locator('#link-code').fill(second.code);
    await page.getByRole('button', { name: 'Vincular', exact: true }).click();
    await page.getByText('¿A qué grupo va la placa?').waitFor({ timeout: 15000 });
    check('quien es dueña de varios grupos elige a cuál va la placa', (await page.getByRole('radio').count()) === 2 && cloud.owners(second.id).length === 0);
    await shot(page, 'vincular-elegir-grupo');
    await page.getByRole('radio', { name: 'Carpa' }).check();
    await page.getByRole('button', { name: 'Vincular', exact: true }).click();
    await toast(page).getByText(`Placa "${second.name}" vinculada`).waitFor({ timeout: 15000 });
    check('la placa queda en el grupo elegido', await until(async () => (await groupSection(page, 'Carpa').locator('article').count()) === 1, 12000));
    await shot(page, 'lista-dos-grupos');

    // Leo entra a «Carpa»: ve sólo la placa de ese grupo
    await joinByApi(karla, carpa, leo);
    check('quien está en un grupo ve sólo las placas de ese grupo', cloud.linked(leo.sub, second.id) && !cloud.linked(leo.sub, first.id));

    await groupSection(page, 'Placas de Karla').getByRole('button', { name: 'Ver el grupo Placas de Karla' }).click();
    await section(panel(page), 'Placas').getByRole('button', { name: 'Mover' }).click();
    check('mover pregunta a qué grupo', (await page.locator('dialog[open] #move-to option').allInnerTexts()).join() === 'Carpa');
    await confirm(page, 'Mover');
    await toast(page).getByText(`"${first.name}" pasó a «Carpa»`).waitFor({ timeout: 10000 });
    check('al mover la placa, la ven los del grupo nuevo', await until(() => cloud.linked(leo.sub, first.id), 10000));
    check('el grupo de origen quedó sin placas', await until(async () => (await text(section(panel(page), 'Placas'))).includes('todavía no tiene placas'), 10000));
    await panel(page).getByRole('button', { name: 'Eliminar grupo' }).click();
    check('eliminar pide confirmación', await page.locator('dialog[open]').getByText('se elimina para vos').isVisible());
    await confirm(page, 'Eliminar grupo');
    await toast(page).getByText('Se eliminó el grupo «Placas de Karla»').waitFor({ timeout: 10000 });
    check('eliminado, queda un solo grupo con las dos placas',
      await until(async () => (await page.getByRole('heading', { level: 2 }).allInnerTexts()).join() === 'Carpa'
        && (await groupSection(page, 'Carpa').locator('article').count()) === 2, 12000));

    await card(page, second).getByRole('button', { name: 'Desvincular' }).click();
    check('desvincular avisa que deja de verla todo el grupo', await page.locator('dialog[open]').getByText('deja de verla todo el grupo').isVisible());
    await confirm(page, 'Desvincular');
    check('al desvincularla no la ve nadie', await losesBoard(page, second) && cloud.owners(second.id).length === 0);
    const again = await api(leo, 'POST', '/api/devices/link', { code: second.code });
    check('y se puede volver a vincular con su código', again.status === 200 && cloud.owners(second.id).join() === leo.sub, `${again.status}`);
    const taken = await api(karla, 'POST', '/api/devices/link', { code: second.code });
    check('una placa de un grupo ajeno no se puede vincular', taken.status === 409 && taken.data.code === 'board_taken', `${taken.status} ${taken.data.code}`);
  }));

  // 6 ──────────────────────────────────────────────────────────────────────
  reports.push(await open('Los límites cortan: la invitación 11 en una hora', async ({ check, browserFor }) => {
    const { account: mora, groupId } = await ownerWithBoard('Mora');
    for (let i = 0; i < 10; i += 1) await inviteByApi(mora, groupId, mail(`invitada${i}`));
    const page = await browserFor(MOBILE);
    await signIn(page, mora);
    await page.getByRole('button', { name: 'Invitar', exact: true }).click();
    await panel(page).getByText('Invitaciones pendientes').waitFor({ timeout: 15000 });
    check('las diez pendientes figuran en el grupo', (await section(panel(page), 'Invitar a alguien').getByRole('button', { name: 'Anular' }).count()) === 10);
    await panel(page).locator('#invite-email').fill(mail('unamas'));
    await panel(page).getByRole('button', { name: 'Invitar', exact: true }).click();
    await panel(page).locator('#invite-error').waitFor({ timeout: 10000 });
    check('la número 11 no sale, y dice por qué', (await text(panel(page).locator('#invite-error'))).includes('hasta 10 invitaciones por hora'));
    check('no quedó creada', (await servers.sql('SELECT count(*)::int AS n FROM invitations WHERE group_id = $1', [groupId]))[0].n === 10);
    await shot(page, 'limite');
  }));

  // 7 ──────────────────────────────────────────────────────────────────────
  reports.push(await open('Con la nube caída al aceptar, la persona queda en el grupo y ve las placas cuando vuelve', async ({ check, browserFor }) => {
    const { account: nora, board, groupId } = await ownerWithBoard('Nora');
    const omar = keycloak.addAccount({ email: mail('omar'), givenName: 'Omar' });
    const { token } = await inviteByApi(nora, groupId, omar.email);
    const page = await browserFor(MOBILE);
    await signIn(page, omar);
    cloud.down = true;
    try {
      await page.goto(`${base}/invitacion#${token}`, { waitUntil: 'domcontentloaded', timeout: LOAD });
      await page.getByRole('button', { name: 'Unirme al grupo' }).click({ timeout: LOAD });
      await page.getByRole('heading', { name: 'Ya sos parte de «Placas de Nora»' }).waitFor({ timeout: 30000 });
      check('se une igual, aunque la nube no responda', (await servers.sql('SELECT role FROM group_members WHERE user_id = $1', [omar.sub]))[0]?.role === 'member');
      check('todavía sin vínculo en la nube', !cloud.linked(omar.sub, board.id));
    } finally {
      cloud.down = false;
    }
    await page.getByRole('link', { name: 'Ver las placas' }).click();
    await page.getByRole('heading', { name: 'Mis placas' }).waitFor({ timeout: LOAD });
    const since = Date.now();
    // El portal completa lo pendiente solo, una vez por minuto
    check('cuando la nube vuelve, ve la placa sin hacer nada', await seesBoard(page, board, 100000), `${Math.round((Date.now() - since) / 1000)} s`);
    check('y quedó vinculado', cloud.linked(omar.sub, board.id));
  }));

  await sleep(200);
  let passed = 0;
  let total = 0;
  for (const report of reports) {
    const summary = report.summary();
    passed += summary.passed;
    total += summary.total;
  }
  return { passed, total };
}
