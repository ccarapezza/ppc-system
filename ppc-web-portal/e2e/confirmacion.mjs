// Confirmaciones antes de regar, de abrir la válvula a mano y de desvincular.
import { DEVICE_ID, createWorld, reporter, signIn, sleep, until } from './lib/mundo.mjs';

const PLACA = `/devices?placa=${DEVICE_ID}`;
const flat = (text) => text.replace(/\s+/g, ' ').trim();

export default async function run({ browser, base, out }) {
  const report = reporter('Confirmación antes de regar');
  const { check } = report;
  const world = createWorld();
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, locale: 'es-AR' });
  await world.install(context, base);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));

  try {
    await signIn(page, base, PLACA);
    const panel = page.locator('section', { hasText: 'Riego · canal 1' }).first();
    await panel.waitFor({ timeout: 30000 });
    const confirm = page.getByRole('dialog', { name: '¿Regar ahora?' });

    // ── Por cantidad: 250 mL con 6 goteros de 4 L/h ──
    await panel.getByLabel('Cantidad por planta, en mililitros').fill('250');
    await panel.getByRole('button', { name: 'Regar' }).click();
    await confirm.waitFor({ timeout: 5000 });
    let text = flat(await confirm.innerText());
    check('«Regar» pide confirmación en vez de regar', world.writes.length === 0, JSON.stringify(world.writes));
    check('el resumen dice la placa y el canal', /Riego de prueba · canal 1/.test(text), text.slice(0, 160));
    check('la cantidad por planta', /Por planta 250 mL/.test(text));
    check('los goteros y su caudal', /Goteros 6 de 4 L\/h/.test(text));
    check('el total estimado en litros', /Total estimado 1,5 L/.test(text));
    check('la duración y a qué hora termina', /Duración 3 min 45 s · termina a las \d{2}:\d{2}/.test(text));
    check('el botón dice cuánto se va a regar', (await confirm.getByRole('button', { name: 'Regar 1,5 L' }).count()) === 1);
    check('el foco arranca en «Cancelar»', await confirm.getByRole('button', { name: 'Cancelar' }).evaluate((el) => el === document.activeElement));
    check('sin avisos de más para un riego corto con varios goteros', !/riego largo|1 solo gotero/.test(text));
    await sleep(400);
    await page.screenshot({ path: `${out}/confirmar-riego.png` });

    await confirm.getByRole('button', { name: 'Cancelar' }).click();
    await confirm.waitFor({ state: 'detached', timeout: 5000 });
    check('«Cancelar» no riega', world.writes.length === 0);

    await panel.getByRole('button', { name: 'Regar' }).click();
    await confirm.waitFor({ timeout: 5000 });
    await page.keyboard.press('Escape');
    await confirm.waitFor({ state: 'detached', timeout: 5000 });
    check('Escape cierra sólo la confirmación: el detalle sigue abierto',
      world.writes.length === 0 && (await page.locator('#detail-title').isVisible()));

    await panel.getByRole('button', { name: 'Regar' }).click();
    await confirm.waitFor({ timeout: 5000 });
    await page.mouse.click(8, 8);   // sobre el fondo, afuera del panel
    await confirm.waitFor({ state: 'detached', timeout: 5000 });
    check('tocar afuera cancela', world.writes.length === 0);

    // ── Por tiempo: 12 minutos, riego largo ──
    await panel.getByRole('radio', { name: 'Por tiempo' }).click();
    await panel.getByLabel('Minutos').fill('12');
    await panel.getByLabel('Segundos').fill('0');
    await panel.getByRole('button', { name: 'Regar' }).click();
    await confirm.waitFor({ timeout: 5000 });
    text = flat(await confirm.innerText());
    check('por tiempo: calcula la cantidad (12 min = 800 mL por planta, 4,8 L)',
      /Por planta 800 mL/.test(text) && /Total estimado 4,8 L/.test(text) && /Duración 12 min/.test(text), text.slice(0, 200));
    check('avisa que es un riego largo', /riego largo/.test(text));
    await confirm.getByRole('button', { name: 'Cancelar' }).click();

    // ── Un solo gotero cargado ──
    world.board.drippers = 1;
    await panel.getByRole('radio', { name: 'Por cantidad' }).click();
    await panel.getByText('1 gotero cargado').waitFor({ timeout: 15000 });
    await panel.getByRole('button', { name: 'Regar' }).click();
    await confirm.waitFor({ timeout: 5000 });
    text = flat(await confirm.innerText());
    check('con 1 gotero avisa que el total puede ser mayor', /1 solo gotero/.test(text) && /Total estimado 250 mL/.test(text), text.slice(0, 200));
    await confirm.getByRole('button', { name: 'Cancelar' }).click();
    world.board.drippers = 6;
    await panel.getByText('1,5 L en total').waitFor({ timeout: 15000 });

    // ── Confirmar: una sola orden ──
    await panel.getByLabel('Cantidad por planta, en mililitros').fill('10');
    await panel.getByRole('button', { name: 'Regar' }).click();
    await confirm.waitFor({ timeout: 5000 });
    await confirm.getByRole('button', { name: /^Regar / }).click();
    await panel.getByText(/Regando/).waitFor({ timeout: 15000 });
    check('al confirmar manda una sola orden, con la cantidad por planta',
      JSON.stringify(world.writes) === JSON.stringify([['irrigation0Ml', 10]]), JSON.stringify(world.writes));
    check('y la confirmación se cierra', (await confirm.count()) === 0);
    await panel.getByRole('button', { name: 'Cortar riego' }).click();
    await until(() => world.board.total === 0, 10000);
    check('cortar no pide confirmación', world.writes.some((w) => w[0] === 'irrigation0Seconds' && w[1] === 0));
    await panel.getByRole('button', { name: 'Regar' }).waitFor({ timeout: 15000 });

    // ── Encender a mano la salida de la válvula ──
    world.writes.length = 0;
    const valve = page.getByRole('switch', { name: /Salida 1/ });
    const valveConfirm = page.getByRole('dialog', { name: '¿Abrir la válvula a mano?' });
    await valve.click();
    await valveConfirm.waitFor({ timeout: 5000 });
    text = flat(await valveConfirm.innerText());
    check('encender la salida de la válvula pide confirmación', world.writes.length === 0);
    check('explica que queda abierta y cuánto sale por hora', /queda abierta hasta que la apagues/.test(text) && /6 goteros de 4 L\/h son unos 24 L por hora/.test(text), text.slice(0, 220));
    await sleep(400);
    await page.screenshot({ path: `${out}/confirmar-valvula.png` });
    await valveConfirm.getByRole('button', { name: 'Cancelar' }).click();
    await valveConfirm.waitFor({ state: 'detached', timeout: 5000 });
    check('«Cancelar» no la enciende', world.writes.length === 0);

    await valve.click();
    await valveConfirm.getByRole('button', { name: 'Abrir la válvula' }).click();
    await until(() => world.board.outputs[0] === true, 10000);
    check('al confirmar la enciende', JSON.stringify(world.writes) === JSON.stringify([['output0', true]]), JSON.stringify(world.writes));
    await page.getByRole('switch', { name: /Salida 1/, checked: true }).waitFor({ timeout: 15000 });
    await valve.click();
    await until(() => world.board.outputs[0] === false, 10000);
    check('apagarla no pide confirmación', (await valveConfirm.count()) === 0 && world.writes.at(-1)?.[1] === false);

    world.writes.length = 0;
    await page.getByRole('switch', { name: /Salida 2/ }).click();
    await until(() => world.board.outputs[1] === true, 10000);
    check('las otras salidas se encienden sin confirmación', JSON.stringify(world.writes) === JSON.stringify([['output1', true]]), JSON.stringify(world.writes));

    // ── Desvincular ──
    await page.getByRole('button', { name: 'Cerrar' }).click();
    const unlinkConfirm = page.getByRole('dialog', { name: '¿Desvincular esta placa?' });
    await page.getByRole('button', { name: 'Desvincular' }).first().click();
    await unlinkConfirm.waitFor({ timeout: 5000 });
    check('desvincular pide confirmación', world.linkCalls.length === 0);
    await unlinkConfirm.getByRole('button', { name: 'Cancelar' }).click();
    await unlinkConfirm.waitFor({ state: 'detached', timeout: 5000 });
    check('«Cancelar» no desvincula', world.linkCalls.length === 0);

    world.linkStatus = 500;
    await page.getByRole('button', { name: 'Desvincular' }).first().click();
    await unlinkConfirm.getByRole('button', { name: 'Desvincular' }).click();
    const failure = page.getByRole('alert').filter({ hasText: 'No se pudo desvincular.' });
    check('si falla, lo avisa', await until(() => failure.isVisible(), 10000));
    check('y manda la orden al servidor del portal', world.linkCalls.length === 1 && world.linkCalls[0].method === 'DELETE', JSON.stringify(world.linkCalls));
    check('el aviso se va solo', await until(async () => (await failure.count()) === 0, 15000));
  } catch (err) {
    check('la prueba terminó sin romperse', false, String(err).slice(0, 400));
    await page.screenshot({ path: `${out}/confirmacion-falla.png` }).catch(() => {});
  }
  check('sin errores de JavaScript en la página', errors.length === 0, errors.join(' | '));
  await context.close();
  return report.summary();
}
