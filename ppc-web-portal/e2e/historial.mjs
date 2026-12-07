// Historial de una placa: tiras de los sensores y del riego, con una nube
// simulada que tiene huecos, riegos repetidos y períodos sin datos.
import { DEVICE_ID, createWorld, reporter, signIn, sleep, until } from './lib/mundo.mjs';

const PLACA = `/devices?placa=${DEVICE_ID}`;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const BUCKET = { '5 minutes': 5 * 60_000, '1 hour': HOUR, '6 hours': 6 * HOUR };
const flat = (text) => text.replace(/\s+/g, ' ').trim();
const path = (page) => {
  const url = new URL(page.url());
  return url.pathname + url.search;
};
const fmt = (digits) => new Intl.NumberFormat('es-AR', { minimumFractionDigits: digits, maximumFractionDigits: digits });

// ── La nube simulada ────────────────────────────────────────────────────────
// Sensores: curvas conocidas, para poder comprobar el valor que muestra el
// cursor. La placa existe hace 10 días, estuvo 2 horas sin conexión (de hace 6
// a hace 4) y perdió la sonda hace 3 horas.
const wave = (t, period, phase = 0) => Math.sin((t / period + phase) * 2 * Math.PI);
const MODEL = {
  temperature: (t) => 24 + 4 * wave(t, DAY, 0.1) + 0.3 * wave(t, 3 * HOUR),
  probeTemperature: (t) => 21 + 3 * wave(t, DAY, 0.2),
  humidity: (t) => 55 - 12 * wave(t, DAY, 0.1),
  vpd: (t) => 1.2 + 0.45 * wave(t, DAY, 0.1),
};
const SPREAD = { temperature: 0.6, probeTemperature: 0.3, humidity: 3, vpd: 0.08 };

function cloud(now) {
  const calls = [];
  const reported = (attribute, start, bucket) => {
    const end = start + bucket;
    if (end <= now - 10 * DAY || start > now) return false;
    if (start >= now - 6 * HOUR && end <= now - 4 * HOUR) return false;
    if (attribute === 'probeTemperature' && start >= now - 3 * HOUR) return false;
    return true;
  };
  const event = (seq, agoMs, fields) => ({
    seq, at: Math.floor((now - agoMs) / 1000), mode: 'pulse', source: 'manual', planned: 225, elapsed: 225,
    ml: 250, lph: 4, drippers: 6, result: 'ok', ...fields,
  });
  // Cada riego llega dos veces (al cerrar y 5 minutos después)
  const twice = (e, arrival) => [{ x: arrival, y: e }, { x: arrival + 5 * 60_000, y: e }];
  const arrivalOf = (e) => e.at * 1000 + e.elapsed * 1000 + 1500;
  const noClock = { ...event(14, 0, { planned: 45, elapsed: 45, ml: 50 }), at: undefined };
  const events = [
    event(2, 25 * DAY, {}),
    event(3, 20 * DAY, { source: 'schedule', mode: 'direct', planned: 0, elapsed: 120, ml: 133.3 }),
    event(5, 12 * DAY, { planned: 450, elapsed: 450, ml: 500 }),
    event(9, 3 * DAY, {}),
    event(10, 3 * DAY - 2 * HOUR, { source: 'schedule', mode: 'direct', planned: 0, elapsed: 120, ml: 133.3 }),
    event(11, 20 * HOUR, {}),
    event(12, 9 * HOUR, { source: 'schedule', mode: 'direct', planned: 0, elapsed: 60, ml: 66.7 }),
    event(13, 2 * HOUR, { elapsed: 90, ml: 100, result: 'stopped' }),
  ];
  const irrigation = [
    ...events.flatMap((e) => twice(e, arrivalOf(e))),
    // Evento de prueba del servidor: no es un riego
    { x: now - 5 * HOUR, y: event(0, 5 * HOUR, {}) },
    // La placa no tenía la hora: llega sin "at", hace 30 minutos
    ...twice(noClock, now - 30 * 60_000),
  ].sort((a, b) => a.x - b.x);

  const state = { empty: false };
  const history = (attribute, query) => {
    calls.push({ attribute, ...query });
    if (state.empty) return [];
    if (attribute === 'irrigation0Event') {
      return irrigation.filter((p) => p.x >= query.fromTimestamp && p.x <= query.toTimestamp);
    }
    const model = MODEL[attribute];
    const bucket = BUCKET[query.interval];
    if (!model || !bucket || query.type !== 'interval') return [];
    const points = [];
    for (let start = Math.floor(query.fromTimestamp / bucket) * bucket; start < query.toTimestamp; start += bucket) {
      if (!reported(attribute, start, bucket)) continue;
      const value = model(start);
      const y = query.formula === 'MIN' ? value - SPREAD[attribute] : query.formula === 'MAX' ? value + SPREAD[attribute] : value;
      points.push({ x: start, y });
    }
    return points;
  };
  // Días (del reloj local) en que hubo algún riego
  const dayOf = (ms) => new Date(ms).toDateString();
  const days = new Set([...events.map((e) => dayOf(e.at * 1000)), dayOf(now - 30 * 60_000 - 45_000)]);
  return { calls, history, state, days: days.size };
}

// ── Lo que se ve ────────────────────────────────────────────────────────────
const strip = (page, name) => page.locator(`section[aria-label="${name}"]`);
const tags = (page) => page.locator('#detail-view svg rect.fill-ink');
const readout = async (page, name) => flat(await strip(page, name).locator('ul').first().innerText());

// Punto de la tira que corresponde a ese momento
async function pointAt(page, name, window, t) {
  const box = await strip(page, name).locator('svg').boundingBox();
  const left = box.x + 40;
  const right = box.x + box.width - 12;
  return { x: left + ((t - window.from) / (window.to - window.from)) * (right - left), y: box.y + 24 + 50 };
}

// Deja la tira en el medio de la pantalla, lejos del encabezado fijo
async function show(page, name) {
  await strip(page, name).locator('svg').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await sleep(150);
}

// El rango de referencia de una tira, leído contra su propio eje: entre qué
// valores quedó dibujado, qué dicen sus límites y qué abarca el eje
async function referenceOf(page, name) {
  const drawn = await strip(page, name).locator('svg').evaluate((svg) => {
    const number = (text) => Number(text.replace(',', '.'));
    const ticks = [...svg.querySelectorAll('text')]
      .filter((t) => t.getAttribute('text-anchor') === 'end' && t.getAttribute('dy') === '0.34em')
      .map((t) => ({ value: number(t.textContent), y: Number(t.getAttribute('y')) }));
    const rect = svg.querySelector('g[data-reference] rect');
    if (!rect || ticks.length < 2) return null;
    const first = ticks[0];
    const last = ticks[ticks.length - 1];
    const valueAt = (py) => first.value + ((py - first.y) * (last.value - first.value)) / (last.y - first.y);
    const top = Number(rect.getAttribute('y'));
    return {
      to: valueAt(top),
      from: valueAt(top + Number(rect.getAttribute('height'))),
      limits: [...svg.querySelectorAll('g[data-reference] text')].map((t) => t.textContent).join(' '),
      lines: svg.querySelectorAll('g[data-reference] line[stroke-dasharray]').length,
      axis: [Math.min(first.value, last.value), Math.max(first.value, last.value)],
      // El rango va detrás de la curva
      behind: Boolean(svg.querySelector('g[data-reference] ~ path')),
    };
  });
  const legend = strip(page, name).locator('[data-reference-legend]');
  return { ...drawn, drawn: drawn !== null, legend: (await legend.count()) ? flat(await legend.innerText()) : '' };
}
const near = (a, b) => Math.abs(a - b) < 0.02;

async function open(browser, base, world, viewport, mobile) {
  const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, locale: 'es-AR' });
  await world.install(context, base);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
  return { context, page, errors };
}

const lastWindow = (calls) => {
  const call = calls[calls.length - 1];
  return { from: call.fromTimestamp, to: call.toTimestamp };
};

export default async function run({ browser, base, out }) {
  const report = reporter('Historial de la placa');
  const { check } = report;
  const now = Date.now();
  const sim = cloud(now);

  // ── En el celular ─────────────────────────────────────────────────────────
  const world = createWorld();
  world.history = sim.history;
  world.board.last = { planned: 0, elapsed: 60, result: 'ok', at: Math.floor((now - 9 * HOUR) / 1000) };
  world.extraAttributes = (a) => ({
    firmwareVersion: a('1.5.0'), irrigation0Event: a(null),
    irrigation0LastSource: a('schedule'), irrigation0LastMode: a('direct'),
  });
  const phone = await open(browser, base, world, { width: 412, height: 915 }, true);
  const { page } = phone;

  try {
    await signIn(page, base);
    await page.getByRole('button', { name: 'Abrir' }).click();
    await page.locator('#detail-title').waitFor({ timeout: 30000 });

    // ── «Último riego» dice quién lo pidió ──
    const last = flat(await page.locator('p', { hasText: 'Último riego' }).first().innerText());
    check('«Último riego» dice el origen', /Último riego (hoy|ayer) a las \d{2}:\d{2}, programado: 66,7 mL por planta en 1 min · completo/.test(last), last);

    // ── Pestañas ──
    const tab = (name) => page.getByRole('tab', { name });
    check('el detalle abre en «Estado»', (await tab('Estado').getAttribute('aria-selected')) === 'true' && sim.calls.length === 0);
    await tab('Historial').click();
    await strip(page, 'Temperatura').locator('svg path').first().waitFor({ timeout: 30000 });
    check('«Historial» queda en la dirección', path(page) === `${PLACA}&vista=historial`, path(page));
    check('arranca en 24 horas', (await page.getByRole('radio', { name: '24 horas' }).getAttribute('aria-checked')) === 'true');

    // ── Lo que le pide a la nube ──
    const sensorCalls = sim.calls.filter((c) => c.attribute !== 'irrigation0Event');
    const asked = [...new Set(sensorCalls.map((c) => `${c.attribute}:${c.formula}`))].sort().join(' ');
    check('pide promedio, mínima y máxima de cada sensor',
      asked === ['humidity', 'probeTemperature', 'temperature', 'vpd'].flatMap((n) => ['AVG', 'MAX', 'MIN'].map((f) => `${n}:${f}`)).sort().join(' '), asked);
    check('resumidos cada 5 minutos, sin rellenar huecos',
      sensorCalls.every((c) => c.type === 'interval' && c.interval === '5 minutes' && c.gapFill === false));
    const window24 = lastWindow(sim.calls);
    check('la ventana son 24 horas y termina en el borde de un tramo',
      window24.to - window24.from === DAY && window24.to % (5 * 60_000) === 0 && window24.to >= now && window24.to - now <= 10 * 60_000,
      JSON.stringify(window24));
    check('los riegos se piden uno por uno',
      sim.calls.filter((c) => c.attribute === 'irrigation0Event').every((c) => c.type === 'all'));
    // 13 consultas por tanda. En modo desarrollo React monta dos veces y salen dos tandas.
    check('una tanda de consultas al abrir', sim.calls.length === 13 || (!process.env.PORTAL_URL && sim.calls.length === 26), String(sim.calls.length));

    // ── Riego ──
    const riego = flat(await strip(page, 'Riego').innerText());
    check('cuenta los riegos sin repetidos ni eventos de prueba', /Riegos 4 Por planta 467 mL En total 2,8 L/.test(riego), riego.slice(0, 200));
    check('separa a mano, programados y cortados',
      /3 a mano · 1 programado · 1 cortado antes de tiempo · 7 min con la válvula abierta/.test(riego), riego.slice(0, 260));
    check('tiene leyenda de los dos orígenes', /A mano Programado Lo que faltó/.test(riego));
    const bars = strip(page, 'Riego').locator('svg path[fill^="var(--color-"]');
    check('una barra por riego', (await bars.count()) === 4, String(await bars.count()));
    check('el riego cortado muestra el contorno de lo pedido', (await strip(page, 'Riego').locator('svg path[stroke-dasharray]').count()) === 1);

    const rows = page.locator('#detail-view li', { hasText: 'por planta' });
    const list = (await rows.allInnerTexts()).map(flat);
    check('la lista tiene los 4 riegos, del más nuevo al más viejo', list.length === 4 && /hora aproximada/.test(list[0]), list.join(' | '));
    check('el riego sin hora de la placa se ubica por la hora de llegada', /^hoy|^ayer/.test(list[0]) && /45 s · completo · hora aproximada/.test(list[0]), list[0]);
    check('el cortado dice cuánto llevaba y cuánto se había pedido',
      /A mano 1 min 30 s de 3 min 45 s · cortado a mano 100 mL por planta 600 mL entre 6 goteros/.test(list[1]), list[1]);
    check('el programado dice que fue con la salida encendida',
      /Programado 1 min con la salida encendida 66,7 mL por planta 400 mL entre 6 goteros/.test(list[2]), list[2]);

    // ── Sensores ──
    const cobalt = strip(page, 'Temperatura').locator('svg path[stroke="var(--color-cobalt)"]');
    const copper = strip(page, 'Temperatura').locator('svg path[stroke="var(--color-copper)"]');
    check('la línea se corta donde la placa no reportó', (await cobalt.count()) === 2 && (await copper.count()) === 2,
      `${await cobalt.count()} y ${await copper.count()} trazos`);
    const bucket5 = 5 * 60_000;
    const lastStart = Math.floor(now / bucket5) * bucket5;
    const rest = await readout(page, 'Temperatura');
    check('sin señalar nada muestra lo último que llegó',
      rest === `Ambiente ${fmt(1).format(MODEL.temperature(lastStart))} °C Sonda — °C`, rest);
    check('y dice de cuándo es', /Lo último que llegó: hoy \d{2}:\d{2}/.test(flat(await page.locator('#detail-view').innerText())));
    check('todavía no hay cursor', (await tags(page).count()) === 0);
    const stats = flat(await strip(page, 'Humedad').innerText());
    check('cada tira resume mínima, promedio y máxima', /mín \d+ prom \d+ máx \d+ %/.test(stats), stats.slice(0, 120));

    // ── El rango aceptable del VPD ──
    const reference = await referenceOf(page, 'VPD');
    check('el VPD marca de fondo el rango aceptable, de 0,4 a 1,6 kPa',
      reference.drawn && near(reference.from, 0.4) && near(reference.to, 1.6) && reference.behind, JSON.stringify(reference));
    check('con sus dos límites marcados y escritos', reference.lines === 2 && reference.limits === '1,6 0,4', JSON.stringify(reference));
    check('y lo explica debajo', reference.legend === 'Rango aceptable: de 0,4 a 1,6 kPa', reference.legend);
    check('las otras tiras no llevan rango', (await page.locator('#detail-view svg g[data-reference]').count()) === 1 &&
      (await page.locator('#detail-view [data-reference-legend]').count()) === 1);
    await strip(page, 'VPD').screenshot({ path: `${out}/historial-celular-vpd.png` });
    await sleep(300);
    await page.screenshot({ path: `${out}/historial-celular.png` });
    await page.locator('.dialog-panel').evaluate((el) => el.scrollTo(0, 620));
    await sleep(300);
    await page.screenshot({ path: `${out}/historial-celular-sensores.png` });
    await page.locator('.dialog-panel').evaluate((el) => el.scrollTo(0, 0));

    // ── El cursor: un toque en una tira señala la misma hora en todas ──
    const t12 = now - 12 * HOUR;
    const start12 = Math.floor(t12 / bucket5) * bucket5;
    await show(page, 'Temperatura');
    let point = await pointAt(page, 'Temperatura', window24, start12 + bucket5 / 2);
    await page.touchscreen.tap(point.x, point.y);
    check('un toque pone el cursor en todas las tiras', await until(async () => (await tags(page).count()) === 4, 5000), String(await tags(page).count()));
    const at12 = await readout(page, 'Temperatura');
    check('la tira muestra el valor de esa hora',
      at12 === `Ambiente ${fmt(1).format(MODEL.temperature(start12))} °C Sonda ${fmt(1).format(MODEL.probeTemperature(start12))} °C`, at12);
    check('y las demás, el suyo', (await readout(page, 'Humedad')) === `${fmt(0).format(MODEL.humidity(start12))} %` &&
      (await readout(page, 'VPD')) === `${fmt(2).format(MODEL.vpd(start12))} kPa`,
      `${await readout(page, 'Humedad')} / ${await readout(page, 'VPD')}`);
    const clock = new Intl.DateTimeFormat('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false }).format(start12);
    const tagText = await strip(page, 'Humedad').locator('svg rect.fill-ink + text').textContent();
    check('la etiqueta del cursor dice la hora', tagText === clock, `${tagText} / ${clock}`);
    check('se puede soltar', (await page.getByRole('button', { name: 'Volver a lo último' }).count()) === 1);
    await page.screenshot({ path: `${out}/historial-celular-cursor.png` });

    // En el hueco no hay valor
    point = await pointAt(page, 'Temperatura', window24, now - 5 * HOUR);
    await page.touchscreen.tap(point.x, point.y);
    check('donde no hubo lecturas no inventa un valor',
      await until(async () => (await readout(page, 'Temperatura')) === 'Ambiente — °C Sonda — °C', 5000), await readout(page, 'Temperatura'));

    // Sobre un riego
    await show(page, 'Riego');
    point = await pointAt(page, 'Riego', window24, now - 2 * HOUR);
    await page.touchscreen.tap(point.x, point.y);
    const detail = strip(page, 'Riego').locator('p').last();
    check('tocar una barra cuenta ese riego', await until(async () =>
      /· 100 mL por planta \(600 mL entre 6 goteros\) · a mano · 1 min 30 s de 3 min 45 s · cortado a mano/.test(flat(await detail.innerText())), 5000),
    flat(await detail.innerText()));

    // Arrastrar de costado lleva el cursor; deslizar hacia arriba mueve la página
    const cdp = await phone.context.newCDPSession(page);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    await page.getByRole('button', { name: 'Volver a lo último' }).click();
    check('«Volver a lo último» saca el cursor', await until(async () => (await tags(page).count()) === 0, 5000));
    await show(page, 'Temperatura');
    const from = await pointAt(page, 'Temperatura', window24, now - 18 * HOUR);
    const to = await pointAt(page, 'Temperatura', window24, start12 + bucket5 / 2);
    await touch('touchStart', from.x, from.y);
    for (let i = 1; i <= 8; i += 1) await touch('touchMove', from.x + ((to.x - from.x) * i) / 8, from.y);
    await touch('touchEnd');
    check('arrastrar de costado lleva el cursor', await until(async () => (await readout(page, 'Temperatura')) === at12, 5000), await readout(page, 'Temperatura'));
    await page.getByRole('button', { name: 'Volver a lo último' }).click();
    await until(async () => (await tags(page).count()) === 0, 5000);
    await show(page, 'Temperatura');
    const scrollBefore = await page.locator('.dialog-panel').evaluate((el) => el.scrollTop);
    const start = await pointAt(page, 'Temperatura', window24, now - 12 * HOUR);
    await touch('touchStart', start.x, start.y);
    for (let i = 1; i <= 8; i += 1) await touch('touchMove', start.x + 1, start.y - 18 * i);
    await touch('touchEnd');
    await sleep(400);
    const scrollAfter = await page.locator('.dialog-panel').evaluate((el) => el.scrollTop);
    check('deslizar hacia arriba sobre una tira mueve la página y no el cursor',
      scrollAfter > scrollBefore && (await tags(page).count()) === 0, `${scrollBefore} -> ${scrollAfter}, ${await tags(page).count()} cursores`);

    // ── Tabla ──
    await strip(page, 'Humedad').locator('summary').click();
    const tableRows = strip(page, 'Humedad').locator('tbody tr');
    const expected = sim.history('humidity', { type: 'interval', interval: '5 minutes', formula: 'AVG', fromTimestamp: window24.from, toTimestamp: window24.to }).length;
    check('los mismos datos se pueden ver en una tabla', await until(async () => (await tableRows.count()) === expected, 5000), `${await tableRows.count()} de ${expected}`);
    await strip(page, 'Humedad').locator('summary').click();

    // ── Otros períodos ──
    await page.locator('.dialog-panel').evaluate((el) => el.scrollTo(0, 0));
    sim.calls.length = 0;
    await page.getByRole('radio', { name: '7 días' }).click();
    check('7 días se pide por hora', await until(() => sim.calls.length === 13 && sim.calls.every((c) => c.attribute === 'irrigation0Event' || c.interval === '1 hour'), 10000));
    check('y queda en la dirección', path(page) === `${PLACA}&vista=historial&rango=7d`, path(page));
    check('aparecen los riegos de la semana', await until(async () => /Riegos 6 /.test(flat(await strip(page, 'Riego').innerText())), 10000));
    check('la nota dice cómo se resume', /Las líneas muestran el promedio por hora/.test(flat(await page.locator('#detail-view').innerText())));
    await sleep(300);
    await page.screenshot({ path: `${out}/historial-celular-7d.png` });

    sim.calls.length = 0;
    await page.getByRole('radio', { name: '30 días' }).click();
    check('30 días se pide cada 6 horas', await until(() => sim.calls.length === 13 && sim.calls.every((c) => c.attribute === 'irrigation0Event' || c.interval === '6 hours'), 10000));
    check('el riego pasa a una barra por día', await until(async () =>
      /Riegos 9 /.test(flat(await strip(page, 'Riego').innerText())) &&
      /Cada barra es lo que recibió una planta en un día/.test(flat(await detail.innerText())), 10000), flat(await detail.innerText()));
    const dayBars = strip(page, 'Riego').locator('svg g');
    check('una barra por cada día con riego', (await dayBars.count()) === sim.days, `${await dayBars.count()} de ${sim.days}`);
    check('la lista muestra los últimos 8', (await rows.count()) === 8, String(await rows.count()));
    await page.getByRole('button', { name: 'Ver los 9 riegos' }).click();
    check('y ofrece ver el resto', await until(async () => (await rows.count()) === 9, 5000), String(await rows.count()));
    await sleep(300);
    await page.screenshot({ path: `${out}/historial-celular-30d.png`, fullPage: false });

    // ── «Atrás» cierra la placa: las pestañas y el período no suman pasos ──
    await page.goBack();
    check('«atrás» cierra la placa', await until(async () => path(page) === '/devices' && (await page.locator('#detail-title').count()) === 0, 10000), path(page));

    // ── Entrar directo con la dirección ──
    sim.calls.length = 0;
    await page.goto(`${base}${PLACA}&vista=historial&rango=7d`, { waitUntil: 'domcontentloaded' });
    await strip(page, 'Temperatura').locator('svg path').first().waitFor({ timeout: 30000 });
    check('la dirección abre el historial en ese período',
      (await page.getByRole('radio', { name: '7 días' }).getAttribute('aria-checked')) === 'true' &&
      sim.calls.every((c) => c.attribute === 'irrigation0Event' || c.interval === '1 hour'));

    // ── La nube falla ──
    world.historyStatus = 500;
    await page.getByRole('radio', { name: '24 horas' }).click();
    const failure = page.getByRole('alert').filter({ hasText: 'No se pudo leer el historial' });
    check('si la nube falla lo avisa', await until(() => failure.isVisible(), 10000));
    check('y deja a la vista lo que ya tenía', (await strip(page, 'Temperatura').locator('svg path').count()) > 0);
    world.historyStatus = 200;
    await failure.getByRole('button', { name: 'Reintentar' }).click();
    check('«Reintentar» lo arregla', await until(async () => (await failure.count()) === 0 &&
      /Las líneas muestran el promedio cada 5 minutos/.test(flat(await page.locator('#detail-view').innerText())), 10000));

    // ── Sin datos ──
    sim.state.empty = true;
    await page.getByRole('radio', { name: '7 días' }).click();
    check('sin riegos lo dice', await until(async () => /Sin riegos en este período/.test(await strip(page, 'Riego').innerText()), 10000));
    check('sin lecturas lo dice, en cada tira',
      (await page.locator('#detail-view svg text', { hasText: 'Sin lecturas en este período' }).count()) === 3);
    check('y sin lecturas no dibuja el rango del VPD',
      (await page.locator('#detail-view svg g[data-reference]').count()) === 0 &&
      (await page.locator('#detail-view [data-reference-legend]').count()) === 0);
    check('los números quedan en cero', /Riegos 0 Por planta 0 mL En total 0 mL/.test(flat(await strip(page, 'Riego').innerText())),
      flat(await strip(page, 'Riego').innerText()).slice(0, 120));
    await page.screenshot({ path: `${out}/historial-celular-vacio.png` });
    sim.state.empty = false;
  } catch (err) {
    check('la prueba del celular terminó sin romperse', false, String(err).slice(0, 400));
    await page.screenshot({ path: `${out}/historial-falla.png` }).catch(() => {});
  }
  check('sin errores de JavaScript en el celular', phone.errors.length === 0, phone.errors.join(' | '));
  await phone.context.close();

  // ── En la computadora, con una placa de firmware viejo ───────────────────
  const oldWorld = createWorld();
  const oldSim = cloud(now);
  oldWorld.history = oldSim.history;
  oldSim.state.empty = false;
  oldWorld.extraAttributes = (a) => ({ firmwareVersion: a('1.4.0'), irrigation0Event: a(null) });
  const desk = await open(browser, base, oldWorld, { width: 1280, height: 900 }, false);
  try {
    const deskPage = desk.page;
    // Con el firmware viejo no hay eventos: la nube simulada no devuelve riegos
    const sensorsOnly = oldSim.history;
    // Y el VPD de esta placa es parejo: nunca sale del rango aceptable
    const calm = (v) => 1 + (v - 1.2) * 0.25;
    oldWorld.history = (attribute, query) => {
      if (attribute === 'irrigation0Event') return [];
      const points = sensorsOnly(attribute, query);
      return attribute === 'vpd' ? points.map((p) => ({ x: p.x, y: calm(p.y) })) : points;
    };
    await signIn(deskPage, base, `${PLACA}&vista=historial`);
    await strip(deskPage, 'Temperatura').locator('svg path').first().waitFor({ timeout: 30000 });
    const riego = flat(await strip(deskPage, 'Riego').innerText());
    check('con firmware anterior al 1.5 explica por qué no hay riegos',
      riego === 'Riego Esta placa tiene el firmware 1.4.0, que no anota los riegos. El registro empieza con el 1.5.0.', riego);

    // El eje del VPD abarca el rango aunque la curva quede adentro
    const reference = await referenceOf(deskPage, 'VPD');
    check('con un VPD parejo el eje igual abarca todo el rango aceptable',
      reference.drawn && reference.axis[0] <= 0.4 && reference.axis[1] >= 1.6 && near(reference.from, 0.4) && near(reference.to, 1.6),
      JSON.stringify(reference));
    await show(deskPage, 'VPD');
    await strip(deskPage, 'VPD').screenshot({ path: `${out}/historial-vpd-rango.png` });

    // Mouse: el cursor sigue al puntero y se va con él
    const window24 = lastWindow(oldSim.calls);
    const bucket5 = 5 * 60_000;
    const start = Math.floor((now - 8 * HOUR) / bucket5) * bucket5;
    await show(deskPage, 'Humedad');
    const point = await pointAt(deskPage, 'Humedad', window24, start + bucket5 / 2);
    await deskPage.mouse.move(point.x, point.y);
    check('con el mouse el cursor sigue al puntero', await until(async () =>
      (await readout(deskPage, 'Humedad')) === `${fmt(0).format(MODEL.humidity(start))} %` && (await tags(deskPage).count()) === 3, 5000),
    `${await readout(deskPage, 'Humedad')}, ${await tags(deskPage).count()} cursores`);
    check('y no queda clavado', (await deskPage.getByRole('button', { name: 'Volver a lo último' }).count()) === 0);
    await deskPage.screenshot({ path: `${out}/historial-escritorio.png` });
    await deskPage.mouse.move(point.x, 12);
    check('al salir de la tira el cursor se va', await until(async () => (await tags(deskPage).count()) === 0, 5000));

    // Teclado
    await strip(deskPage, 'VPD').locator('[role=group]').focus();
    await deskPage.keyboard.press('ArrowLeft');
    const lastStart = Math.floor(now / bucket5) * bucket5;
    check('con las flechas se recorre el tiempo', await until(async () =>
      (await readout(deskPage, 'VPD')) === `${fmt(2).format(calm(MODEL.vpd(lastStart - bucket5)))} kPa` && (await tags(deskPage).count()) === 3, 5000),
    await readout(deskPage, 'VPD'));
    await deskPage.keyboard.press('Escape');
    check('Escape suelta el cursor sin cerrar la placa',
      await until(async () => (await tags(deskPage).count()) === 0, 5000) && (await deskPage.locator('#detail-title').isVisible()));
    await deskPage.keyboard.press('Escape');
    check('otro Escape cierra la placa', await until(async () => (await deskPage.locator('#detail-title').count()) === 0, 5000));
  } catch (err) {
    check('la prueba de la computadora terminó sin romperse', false, String(err).slice(0, 400));
    await desk.page.screenshot({ path: `${out}/historial-falla-escritorio.png` }).catch(() => {});
  }
  check('sin errores de JavaScript en la computadora', desk.errors.length === 0, desk.errors.join(' | '));
  await desk.context.close();

  return report.summary();
}
