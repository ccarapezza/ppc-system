// La sesión del portal: ingreso, renovación del token, vuelta del segundo
// plano, cortes de red y sesión terminada. Cada escenario tiene su propio
// navegador limpio y su propio mundo simulado; corren a la vez.
import { DEVICE_ID, IDP, alerts, createWorld, reporter, signIn, sleep, until } from './lib/mundo.mjs';

const PLACA = `/devices?placa=${DEVICE_ID}`;
const MOBILE = { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, locale: 'es-AR' };

const banner = (page) => page.getByText('Sin conexión. Reintentando…');
const connected = (page) => page.getByText('Conectado a la nube');
const detail = (page) => page.locator('#detail-title');
const expiredDialog = (page) => page.getByRole('alertdialog');
const path = (page) => {
  const url = new URL(page.url());
  return url.pathname + url.search;
};
const storedUser = (page) => page.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith('oidc.user:')));

async function scenario(browser, base, title, setup, body) {
  const report = reporter(title);
  const world = createWorld();
  setup?.(world);
  const context = await browser.newContext(MOBILE);
  await world.install(context, base);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
  try {
    await body({ world, context, page, check: report.check });
  } catch (err) {
    report.check('el escenario terminó sin romperse', false, String(err).slice(0, 300));
  }
  report.check('sin errores de JavaScript en la página', errors.length === 0, errors.join(' | '));
  await context.close();
  return report;
}

export default async function run({ browser, base, out }) {
  const scenarios = [
    // 1 ────────────────────────────────────────────────────────────────────
    scenario(browser, base, 'Entrar directo a una placa sin sesión', null, async ({ world, page, check }) => {
      await page.goto(base + PLACA, { waitUntil: 'domcontentloaded', timeout: 90000 });
      await detail(page).waitFor({ timeout: 90000 });
      check('lleva al ingreso y vuelve a la misma placa', path(page) === PLACA, path(page));
      check('pasó una sola vez por el ingreso', world.authorizeCalls === 1, String(world.authorizeCalls));
      check('la sesión queda guardada aunque se cierre la pestaña (localStorage)', await storedUser(page));
      check('no quedan avisos', (await alerts(page)).length === 0, (await alerts(page)).join(' | '));

      // El botón «atrás» no cierra un detalle al que se entró directo: lo cierra la ×
      await page.getByRole('button', { name: 'Cerrar' }).click();
      await detail(page).waitFor({ state: 'detached', timeout: 5000 });
      check('cerrar el detalle deja la lista', path(page) === '/devices', path(page));
      await page.getByRole('button', { name: 'Abrir' }).first().click();
      await detail(page).waitFor({ timeout: 5000 });
      check('abrir una placa la pone en la dirección', path(page) === PLACA, path(page));
      await page.goBack();
      await detail(page).waitFor({ state: 'detached', timeout: 5000 });
      check('el botón «atrás» cierra el detalle', path(page) === '/devices', path(page));
    }),

    // 2 ────────────────────────────────────────────────────────────────────
    scenario(browser, base, 'Renovación del token con la página abierta (token de 60 s)', null, async ({ world, page, check }) => {
      await signIn(page, base);
      const t0 = Date.now();
      await sleep(70000);
      const renewals = world.renewals(t0).length;
      check('renueva antes de que venza', renewals >= 1, `${renewals} renovaciones en 70 s`);
      check('no renueva más de 2 veces por minuto', renewals <= 2, `${renewals} renovaciones en 70 s`);
      const rejected = world.queries.filter((q) => q.status !== 200).length;
      check('ninguna consulta salió con el token vencido', rejected === 0, `${rejected} rechazadas de ${world.queries.length}`);
      check('sigue conectado y sin avisos', (await connected(page).count()) === 1 && (await alerts(page)).length === 0);
    }),

    // 3 ────────────────────────────────────────────────────────────────────
    scenario(browser, base, 'Sin red hasta que vence el token (el caso del celular)', (w) => { w.tokenLifetime = 20; }, async ({ world, page, check }) => {
      await signIn(page, base, PLACA);
      await detail(page).waitFor({ timeout: 30000 });
      const logins = world.authorizeCalls;

      world.network = false;
      check('avisa que no hay conexión y que reintenta', await until(() => banner(page).isVisible(), 45000));
      check('no dice que la sesión venció', (await expiredDialog(page).count()) === 0);
      await sleep(8000);   // varios reintentos fallidos
      await page.screenshot({ path: `${out}/sesion-sin-red.png` });

      // Vuelve la red, sin ningún aviso del navegador: se recupera sola
      world.network = true;
      const t0 = Date.now();
      const back = await until(async () => (await banner(page).count()) === 0 && (await connected(page).count()) === 1, 45000);
      check('al volver la red se recupera sola, sin recargar', back, `${Math.round((Date.now() - t0) / 1000)} s`);
      check('no hizo falta ingresar de nuevo', world.authorizeCalls === logins, String(world.authorizeCalls - logins));
      check('sigue en la misma placa', path(page) === PLACA && (await detail(page).isVisible()), path(page));
      check('no queda ningún aviso pegado', (await alerts(page)).length === 0, (await alerts(page)).join(' | '));

      // Otra vez, ahora con el aviso «volvió la conexión» del navegador: es inmediato
      world.network = false;
      await until(() => banner(page).isVisible(), 45000);
      await sleep(6000);
      world.network = true;
      const t1 = Date.now();
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      const fast = await until(async () => (await banner(page).count()) === 0 && (await connected(page).count()) === 1, 6000);
      check('con el aviso de conexión del navegador vuelve enseguida', fast, `${Date.now() - t1} ms`);
    }),

    // 4 ────────────────────────────────────────────────────────────────────
    scenario(browser, base, 'La sesión terminó de verdad (Keycloak ya no la reconoce)', (w) => { w.tokenLifetime = 20; }, async ({ world, page, check }) => {
      await signIn(page, base, PLACA);
      await detail(page).waitFor({ timeout: 30000 });
      const logins = world.authorizeCalls;

      // Con la sesión de Keycloak también caída: tiene que mostrar el formulario
      world.sessionAlive = false;
      world.ssoCookie = false;
      const seen = await until(async () => (await expiredDialog(page).count()) === 1 || page.url().startsWith(IDP), 45000);
      check('avisa «Tu sesión venció» o ya fue al ingreso', seen);
      if (await expiredDialog(page).count()) {
        const text = (await expiredDialog(page).innerText()).replace(/\s+/g, ' ');
        check('el aviso explica y ofrece ingresar', /Tu sesión venció/.test(text) && /Ingresar ahora/.test(text), text.slice(0, 120));
        await page.screenshot({ path: `${out}/sesion-vencida.png` }).catch(() => {});
      }
      await page.waitForURL((url) => url.href.startsWith(IDP), { timeout: 15000 });
      check('redirige solo al ingreso', true);
      check('una sola redirección', world.authorizeCalls === logins + 1, String(world.authorizeCalls - logins));

      await page.locator('#entrar').click();
      await detail(page).waitFor({ timeout: 30000 });
      check('después de ingresar vuelve a la misma placa', path(page) === PLACA, path(page));
      check('conectado y sin avisos', await until(async () => (await connected(page).count()) === 1 && (await alerts(page)).length === 0, 15000));
    }),

    // 5 ────────────────────────────────────────────────────────────────────
    scenario(browser, base, 'Volver a abrir el portal con el token vencido', (w) => { w.tokenLifetime = 20; }, async ({ world, page, check }) => {
      await signIn(page, base, PLACA);
      const logins = world.authorizeCalls;
      // La pestaña queda en otra cosa hasta que el token vence
      await page.goto('about:blank');
      await sleep(23000);
      await page.goto(base + PLACA, { waitUntil: 'domcontentloaded' });
      await detail(page).waitFor({ timeout: 30000 });
      check('entra directo a la placa, sin pasar por el ingreso', world.authorizeCalls === logins, String(world.authorizeCalls - logins));
      check('renovó el token al cargar', world.renewals().some((c) => c.result === 'ok'));
      check('conectado y sin avisos', await until(async () => (await connected(page).count()) === 1 && (await alerts(page)).length === 0, 15000));

      // Lo mismo, pero la sesión terminó mientras tanto: va al ingreso y vuelve
      await page.goto('about:blank');
      await sleep(23000);
      world.sessionAlive = false;
      await page.goto(base + PLACA, { waitUntil: 'domcontentloaded' });
      await detail(page).waitFor({ timeout: 30000 });
      check('con la sesión terminada pasa por el ingreso y vuelve a la placa',
        world.authorizeCalls === logins + 1 && path(page) === PLACA, `${world.authorizeCalls - logins} · ${path(page)}`);
    }),

    // 6 ────────────────────────────────────────────────────────────────────
    scenario(browser, base, 'Segundo plano: la página congelada hasta que vence el token', (w) => { w.tokenLifetime = 20; }, async ({ world, context, page, check }) => {
      await signIn(page, base, PLACA);
      const logins = world.authorizeCalls;
      const cdp = await context.newCDPSession(page);
      await cdp.send('Page.setWebLifecycleState', { state: 'frozen' });
      await sleep(25000);
      await cdp.send('Page.setWebLifecycleState', { state: 'active' });
      const t0 = Date.now();
      const ok = await until(async () => world.queries.some((q) => q.at > t0 && q.status === 200), 10000);
      check('al volver sigue leyendo las placas', ok);
      const stale = world.queries.filter((q) => q.at > t0 && q.status === 401).length;
      check('no mandó ninguna consulta con el token vencido', stale === 0, String(stale));
      check('sin avisos y sin ingresar de nuevo', (await alerts(page)).length === 0 && world.authorizeCalls === logins, (await alerts(page)).join(' | '));
    }),

    // 7 ────────────────────────────────────────────────────────────────────
    scenario(browser, base, 'El ingreso falla una y otra vez: no entra en un bucle', (w) => {
      // Los tokens salen ya vencidos y Keycloak no acepta renovarlos, ni ingresando de nuevo
      w.tokenLifetime = 0;
      w.sessionAlive = false;
      w.reviveOnLogin = false;
    }, async ({ world, page, check }) => {
      await page.goto(`${base}/devices`, { waitUntil: 'domcontentloaded', timeout: 90000 });
      const stopped = await until(async () =>
        (await page.getByRole('alertdialog').count()) === 1 && (await page.getByText('Abriendo el ingreso…').count()) === 0, 60000);
      await sleep(4000);
      check('frena las redirecciones automáticas', stopped && world.authorizeCalls <= 2, `${world.authorizeCalls} pasadas por el ingreso`);
      check('queda el botón para ingresar a mano', (await page.getByRole('button', { name: 'Ingresar ahora' }).count()) === 1);
      const calls = world.authorizeCalls;
      await sleep(4000);
      check('y no sigue redirigiendo', world.authorizeCalls === calls, String(world.authorizeCalls - calls));
      await page.screenshot({ path: `${out}/sesion-tope.png` });
    }),

    // 8 ────────────────────────────────────────────────────────────────────
    scenario(browser, base, 'El ingreso vuelve con error', null, async ({ world, page, check }) => {
      await page.goto(`${base}/devices?error=access_denied&state=inventado`, { waitUntil: 'domcontentloaded', timeout: 90000 });
      const dialog = page.getByRole('alertdialog');
      await dialog.waitFor({ timeout: 30000 });
      const text = (await dialog.innerText()).replace(/\s+/g, ' ');
      check('explica que no se pudo completar el ingreso', /No se pudo completar el ingreso/.test(text), text.slice(0, 120));
      await sleep(3000);
      check('no redirige solo', world.authorizeCalls === 0, String(world.authorizeCalls));
      check('limpia el error de la dirección', path(page) === '/devices', path(page));
      await dialog.getByRole('button', { name: 'Probar de nuevo' }).click();
      await page.getByText('Riego de prueba').first().waitFor({ timeout: 30000 });
      check('«Probar de nuevo» ingresa', world.authorizeCalls === 1);
    }),

    // 9 ────────────────────────────────────────────────────────────────────
    scenario(browser, base, 'Salir', null, async ({ world, page, check }) => {
      await signIn(page, base);
      const logins = world.authorizeCalls;
      await page.getByRole('button', { name: 'Salir' }).click();
      await page.waitForURL(`${base}/`, { timeout: 20000 });
      await page.getByRole('button', { name: 'Ingresar' }).first().waitFor({ timeout: 20000 });
      await sleep(3000);
      check('queda en la portada, sin sesión', path(page) === '/' && world.logoutCalls === 1, path(page));
      check('no vuelve a ingresar solo', world.authorizeCalls === logins, String(world.authorizeCalls - logins));
      check('borra la sesión guardada', !(await storedUser(page)));
    }),

    // 10 ───────────────────────────────────────────────────────────────────
    scenario(browser, base, 'La nube rechaza un token que parecía vigente', null, async ({ world, page, check }) => {
      await signIn(page, base);
      const before = world.renewals().length;
      const t0 = Date.now();
      world.rejectNextQuery = 1;
      const retried = await until(() => {
        const after = world.queries.filter((q) => q.at >= t0);
        const rejected = after.findIndex((q) => q.status === 401);
        return rejected >= 0 && after.slice(rejected + 1).some((q) => q.status === 200);
      }, 15000);
      check('renueva el token y repite la consulta', retried && world.renewals().length === before + 1,
        `${world.renewals().length - before} renovaciones`);
      check('sin avisos', (await alerts(page)).length === 0 && (await connected(page).count()) === 1, (await alerts(page)).join(' | '));
    }),

    // 11 ───────────────────────────────────────────────────────────────────
    scenario(browser, base, 'La nube no responde (la sesión está bien)', null, async ({ world, page, check }) => {
      await signIn(page, base);
      world.cloudStatus = 502;
      const alert = page.getByRole('alert').filter({ hasText: 'No se pudo conectar con la nube' });
      check('avisa que no se pudo conectar con la nube', await until(() => alert.isVisible(), 15000));
      check('no dice que la sesión venció', (await expiredDialog(page).count()) === 0);
      const t0 = Date.now();
      await sleep(30000);
      const tries = world.queries.filter((q) => q.at > t0).length;
      check('espacia los reintentos', tries >= 1 && tries <= 4, `${tries} consultas en 30 s`);
      world.cloudStatus = 200;
      const cleared = await until(async () => (await alert.count()) === 0 && (await connected(page).count()) === 1, 35000);
      check('cuando vuelve, el aviso se va solo', cleared);
    }),

    // 12 ───────────────────────────────────────────────────────────────────
    scenario(browser, base, 'Keycloak responde con error del servidor al renovar', (w) => { w.tokenLifetime = 20; }, async ({ world, page, check }) => {
      await signIn(page, base);
      const logins = world.authorizeCalls;
      world.tokenStatus = 502;
      check('lo trata como un corte y reintenta', await until(() => banner(page).isVisible(), 45000));
      check('no da la sesión por vencida', (await expiredDialog(page).count()) === 0 && world.authorizeCalls === logins);
      world.tokenStatus = 200;
      await page.getByRole('button', { name: 'Reintentar' }).click();
      check('«Reintentar» la recupera', await until(async () => (await banner(page).count()) === 0 && (await connected(page).count()) === 1, 10000));
    }),
  ];

  const reports = await Promise.all(scenarios);
  return reports.map((r) => r.summary()).reduce(
    (sum, r) => ({ passed: sum.passed + r.passed, total: sum.total + r.total }), { passed: 0, total: 0 });
}
