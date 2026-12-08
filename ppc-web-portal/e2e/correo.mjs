// Las invitaciones por correo, de punta a punta: el portal manda por SMTP a un
// servidor de correo de prueba (Mailpit) y acá se lee lo que llegó, se lo mira
// como lo vería quien lo recibe y se sigue su link. Nada sale de esta PC.
//
// Corre con su propio portal (el de las otras pruebas no tiene correo
// configurado); lo demás es lo mismo que en la de grupos. Con correo, el
// Keycloak simulado verifica los emails, como el de producción: para unirse
// hace falta el email verificado, y se puede invitar también como Dueño.
import { join } from 'node:path';
import { DESKTOP, LOAD, mail, MOBILE, panel, path, section, text, groupTools } from './lib/grupo.mjs';
import { sleep, until } from './lib/mundo.mjs';

export default async function run({ browser, base, out, servers, portalLog }) {
  const { keycloak, cloud, mail: mailbox } = servers;
  const shot = (page, name) => page.screenshot({ path: join(out, `correo-${name}.png`), fullPage: true });
  const { api, ownerWithBoard, open, signIn, inviteFromPanel, seesBoard } = groupTools({ browser, base, servers });

  // La dueña, con el grupo abierto y lista para invitar
  async function ownerAtGroup(browserFor, account, groupId, options) {
    const page = await browserFor(options);
    await signIn(page, account);
    await page.goto(`${base}/devices?grupo=${groupId}`, { waitUntil: 'domcontentloaded', timeout: LOAD });
    await panel(page).locator('#invite-email').waitFor({ timeout: LOAD });
    return page;
  }
  const pendingOf = (page) => section(panel(page), 'Invitar a alguien');
  const tokenOf = (link) => link.split('#')[1] ?? '';
  // El link va solo en su renglón del texto (el correo viaja con \r\n)
  const carries = (message, link) => message.Text.split(/\r?\n/).includes(link);

  const reports = [];

  // 1 ──────────────────────────────────────────────────────────────────────
  reports.push(await open('La invitación llega por correo: con el link del correo la persona se registra y se une', async ({ check, browserFor }) => {
    await mailbox.clear();
    const { account: ana, board, groupId } = await ownerWithBoard('Ana');
    const betoEmail = mail('beto');

    const owner = await ownerAtGroup(browserFor, ana, groupId, DESKTOP);
    const shown = await inviteFromPanel(owner, betoEmail);
    check('la pantalla dice que mandó el correo, y deja el link por si no llega',
      await panel(owner).getByText(`Le mandamos un correo a ${betoEmail}. Si no le llega, copiá el link y mandáselo vos, en un mensaje privado.`).isVisible()
      && shown.startsWith(`${base}/invitacion#`) && /^[A-Za-z0-9_-]{43}$/.test(tokenOf(shown)));
    await pendingOf(owner).getByRole('button', { name: 'Reenviar' }).waitFor({ timeout: 15000 });
    const pending = await text(pendingOf(owner));
    check('la pendiente ofrece «Reenviar» en vez de «Link nuevo», y dice qué hace',
      await pendingOf(owner).getByRole('button', { name: 'Reenviar' }).isVisible()
      && (await pendingOf(owner).getByRole('button', { name: 'Link nuevo' }).count()) === 0
      && pending.includes('Reenviar manda otro correo con un link nuevo: el anterior deja de servir.'), pending.slice(-160));
    check('el servidor avisa al arrancar por dónde manda el correo', portalLog().includes('[correo] las invitaciones se mandan por 127.0.0.1:'));
    await shot(owner, 'panel-enviado');

    const arrived = await mailbox.waitFor(1);
    const message = arrived[0];
    check('llegó un solo correo', arrived.length === 1, `${arrived.length}`);
    check('va sólo a la persona invitada, de parte del portal',
      message.To.length === 1 && message.To[0].Address === betoEmail && (message.Cc ?? []).length === 0 && (message.Bcc ?? []).length === 0
      && message.From.Address === 'invitaciones@ejemplo.test' && message.From.Name === 'PPC de prueba', JSON.stringify([message.From, message.To]));
    check('responderlo le escribe a quien invitó', message.ReplyTo.length === 1 && message.ReplyTo[0].Address === ana.email, JSON.stringify(message.ReplyTo));
    check('el asunto dice quién invita y a qué grupo', message.Subject === 'Ana Prueba te invitó al grupo «Placas de Ana» en PPC', message.Subject);
    const hrefs = [...message.HTML.matchAll(/href="([^"]*)"/g)].map((found) => found[1]);
    check('el único link del correo es el de la invitación: el mismo que muestra la pantalla',
      hrefs.length === 1 && hrefs[0] === shown && carries(message, shown), `${hrefs.length} links`);
    check('el texto dice el rol, para quién es y que es personal',
      message.Text.includes('Entrás como Miembro') && message.Text.includes(`es para ${betoEmail}`) && message.Text.includes('Es personal: no lo reenvíes.'));
    check('y que se puede ignorar si no se conoce a quien invita', message.Text.includes(`Ana Prueba (${ana.email})`) && message.Text.includes('ignorá este correo'));
    check('no lleva adjuntos, imágenes ni programas',
      message.Attachments.length === 0 && message.Inline.length === 0 && !/<img|<script|<link|url\(/i.test(message.HTML));

    // Como lo ve quien lo recibe: en la computadora y en el celular
    const desk = await browserFor(DESKTOP);
    await desk.setContent(message.HTML, { waitUntil: 'load' });
    await shot(desk, 'mensaje-escritorio');
    const reader = await browserFor(MOBILE);
    const asked = [];
    reader.on('request', (request) => asked.push(request.url()));
    await reader.setContent(message.HTML, { waitUntil: 'load' });
    await sleep(300);
    check('abrir el correo no le pide nada a ningún servidor', asked.length === 0, asked.join(' ').slice(0, 200));
    check('en un celular entra a lo ancho, sin desplazarse de costado',
      await reader.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), await reader.evaluate(() => `${document.documentElement.scrollWidth} de ${window.innerWidth}`));
    const seen = await text(reader.locator('body'));
    check('se lee el grupo, quién invita y hasta cuándo sirve',
      seen.includes('Placas de Ana') && seen.includes('Ana Prueba te invitó a sumarte.') && /Sirve una sola vez, hasta el \d+ de \w+, y es para /.test(seen), seen.slice(0, 200));
    await shot(reader, 'mensaje-celular');

    // Sigue el botón del correo, sin cuenta
    await reader.getByRole('link', { name: 'Ver la invitación' }).click();
    await reader.getByRole('heading', { name: 'Placas de Ana' }).waitFor({ timeout: LOAD });
    check('el botón del correo abre la invitación en el portal', path(reader) === '/invitacion', path(reader));
    await reader.locator('article').getByRole('button', { name: 'Crear cuenta' }).click();
    await reader.locator('input[name=nombre]').waitFor({ timeout: LOAD });
    check('el registro llega con el email del correo cargado', (await reader.locator('input[name=email]').inputValue()) === betoEmail);
    await reader.locator('input[name=nombre]').fill('Beto');
    await reader.getByRole('button', { name: 'Registrarme' }).click();
    // Keycloak le pide verificar el email y le manda un correo: lo abre en otra pestaña
    await reader.getByRole('heading', { name: 'Verificá tu email' }).waitFor({ timeout: LOAD });
    check('al registrarse, Keycloak le pide verificar el email antes de volver', path(reader) !== '/invitacion' && keycloak.account(betoEmail).verified === false);
    const verifyLink = await reader.locator('#link-del-correo').getAttribute('href');
    const tab = await reader.context().newPage();
    await tab.goto(new URL(verifyLink, servers.base).href, { waitUntil: 'domcontentloaded', timeout: LOAD });
    await tab.getByRole('button', { name: 'Unirme al grupo' }).waitFor({ timeout: LOAD });
    check('con el link de verificación, la otra pestaña sigue en la invitación (el link quedó guardado en el navegador)', path(tab) === '/invitacion');
    await tab.getByRole('button', { name: 'Unirme al grupo' }).click();
    await tab.getByRole('heading', { name: 'Ya sos parte de «Placas de Ana»' }).waitFor({ timeout: 15000 });
    check('ya unido, el link no queda guardado', (await tab.evaluate(() => window.localStorage.getItem('ppc.invitacion'))) === null);
    const beto = keycloak.account(betoEmail);
    check('queda en el grupo y vinculado a la placa en la nube', cloud.linked(beto.sub, board.id));
    await tab.getByRole('link', { name: 'Ver las placas' }).click();
    check('y ve la placa en «Mis placas»', await seesBoard(tab, board, 20000));
    check('unirse no manda más correos', (await mailbox.messages()).length === 1);
    check('el servidor no dejó escrito el link en ningún lado', !portalLog().includes(tokenOf(shown)));
  }));

  // 2 ──────────────────────────────────────────────────────────────────────
  reports.push(await open('«Reenviar» manda otro correo con un link nuevo; el del primero deja de servir', async ({ check, browserFor }) => {
    await mailbox.clear();
    const { account: gabi, groupId } = await ownerWithBoard('Gabi');
    const invited = mail('hugo');

    const owner = await ownerAtGroup(browserFor, gabi, groupId, MOBILE);
    const first = await inviteFromPanel(owner, invited);
    check('llega el primer correo', (await mailbox.waitFor(1)).length === 1);

    await pendingOf(owner).getByRole('button', { name: 'Reenviar' }).click();
    check('«Reenviar» muestra otro link', await until(async () => {
      const now = await owner.locator('#invitation-link').inputValue().catch(() => first);
      return now !== first && now.startsWith(`${base}/invitacion#`);
    }, 15000));
    const second = await owner.locator('#invitation-link').inputValue();
    check('y avisa que lo mandó por correo', await panel(owner).getByText(`Le mandamos un correo a ${invited}.`).isVisible());
    check('sigue habiendo una sola pendiente para ese email', (await pendingOf(owner).getByText(invited, { exact: true }).count()) === 1);
    await shot(owner, 'panel-reenviado-celular');

    const all = await mailbox.waitFor(2);
    const carrying = (link) => all.filter((message) => carries(message, link));
    check('llega un segundo correo a la misma persona', all.length === 2 && all.every((message) => message.To[0].Address === invited), `${all.length}`);
    check('uno lleva el link anterior y el otro el nuevo', carrying(first).length === 1 && carrying(second).length === 1 && carrying(first)[0].ID !== carrying(second)[0].ID);

    const guest = await browserFor(MOBILE);
    const opens = async (link, heading) => {
      await guest.goto(`${base}/`, { waitUntil: 'domcontentloaded', timeout: LOAD });
      await guest.goto(link, { waitUntil: 'domcontentloaded', timeout: LOAD });
      return until(async () => (await guest.getByRole('heading', { name: heading }).count()) === 1, LOAD);
    };
    check('el link del primer correo ya no sirve', await opens(first, 'Esta invitación no existe o ya no sirve'));
    check('el del segundo sí', await opens(second, 'Placas de Gabi'));
  }));

  // 3 ──────────────────────────────────────────────────────────────────────
  reports.push(await open('Se invita como Dueño; una cuenta de antes, sin el email verificado, lo confirma y se une', async ({ check, browserFor }) => {
    await mailbox.clear();
    const { account: lola, board, groupId } = await ownerWithBoard('Lola');
    const maraEmail = mail('mara');
    const owner = await ownerAtGroup(browserFor, lola, groupId, DESKTOP);
    const role = panel(owner).locator('#invite-role');
    await role.waitFor({ timeout: 15000 });
    check('con los emails verificados se elige el rol al invitar: Miembro o Dueño',
      JSON.stringify(await role.locator('option').allInnerTexts()) === JSON.stringify(['Miembro', 'Dueño']) && (await role.inputValue()) === 'member');
    await role.selectOption('owner');
    const help = await text(panel(owner).locator('#invite-role-help'));
    check('y dice qué puede hacer un dueño', help.includes('Entra como Dueño') && help.includes('También puede quitar a otros dueños, vos incluido.'), help);
    const link = await inviteFromPanel(owner, maraEmail);
    check('vuelve a Miembro para la próxima', (await role.inputValue()) === 'member');
    const [sent] = await mailbox.waitFor(1);
    check('el correo dice que entra como Dueño', sent.Text.includes('Entrás como Dueño'), sent.Text.match(/Entrás[^\n]*/)?.[0]);
    check('y la pendiente figura como Dueño', (await text(pendingOf(owner))).includes('Dueño ·'));
    await shot(owner, 'invitar-duenio');

    // Mara tenía cuenta y sesión de antes de que se verificaran los emails
    const mara = keycloak.addAccount({ email: maraEmail, givenName: 'Mara', verified: false });
    keycloak.verifying = false;
    const guest = await browserFor(MOBILE);
    await signIn(guest, mara);
    keycloak.verifying = true;
    await guest.goto(link, { waitUntil: 'domcontentloaded', timeout: LOAD });
    await guest.getByText('Falta confirmar tu email').waitFor({ timeout: LOAD });
    check('con la cuenta invitada pero sin verificar, pide confirmar el email y no ofrece unirse',
      (await guest.getByRole('button', { name: 'Unirme al grupo' }).count()) === 0 && (await guest.getByRole('button', { name: 'Confirmar mi email' }).isVisible()));
    await shot(guest, 'confirmar-email');
    const early = await api(mara, 'POST', '/api/invitations/accept', { token: tokenOf(link) });
    check('el servidor tampoco la deja unirse', early.status === 403 && early.data.code === 'email_unverified', `${early.status} ${early.data.code}`);

    await guest.getByRole('button', { name: 'Confirmar mi email' }).click();
    await guest.locator('input[name=email]').waitFor({ timeout: LOAD });
    check('«Confirmar mi email» vuelve a pedir el ingreso, con su email cargado',
      keycloak.authorizeCalls.at(-1)?.prompt === 'login' && (await guest.locator('input[name=email]').inputValue()) === maraEmail);
    await guest.getByRole('button', { name: 'Entrar' }).click();
    await guest.getByRole('heading', { name: 'Verificá tu email' }).waitFor({ timeout: LOAD });
    await guest.locator('#link-del-correo').click();
    await guest.getByRole('button', { name: 'Unirme al grupo' }).click({ timeout: LOAD });
    await guest.getByRole('heading', { name: 'Ya sos parte de «Placas de Lola»' }).waitFor({ timeout: 15000 });
    const mine = await api(mara, 'GET', '/api/groups');
    check('ya verificada, se une como Dueña', mine.data.groups?.[0]?.role === 'owner', JSON.stringify(mine.data.groups?.map((g) => g.role)));
    check('y queda vinculada a la placa en la nube', cloud.linked(mara.sub, board.id));
  }));

  // 4 ── Va última: apaga el servidor de correo ────────────────────────────
  reports.push(await open('Si el servidor de correo no contesta, la invitación queda y se ofrece el link', async ({ check, browserFor }) => {
    const { account: irma, groupId } = await ownerWithBoard('Irma');
    const invited = mail('juan');
    const owner = await ownerAtGroup(browserFor, irma, groupId, DESKTOP);

    mailbox.stop();
    const since = Date.now();
    const link = await inviteFromPanel(owner, invited);
    check('avisa que el correo no salió y deja el link para mandarlo a mano',
      await panel(owner).getByText(`No pudimos mandarle el correo a ${invited}. Copiá el link y mandáselo vos, en un mensaje privado.`).isVisible(), `${Date.now() - since} ms`);
    // La lista de pendientes se vuelve a pedir después de mostrar el aviso
    check('la invitación quedó entre las pendientes', await until(async () => (await pendingOf(owner).getByText(invited, { exact: true }).count()) === 1, 15000));
    await shot(owner, 'panel-sin-correo');

    const guest = await browserFor(MOBILE);
    await guest.goto(link, { waitUntil: 'domcontentloaded', timeout: LOAD });
    check('y el link sirve igual', await until(async () => (await guest.getByRole('heading', { name: 'Placas de Irma' }).count()) === 1, LOAD));
    check('el servidor anota que no pudo mandarlo, sin escribir el link',
      portalLog().includes('no se pudo mandar el correo de la invitación') && !portalLog().includes(tokenOf(link)));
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
