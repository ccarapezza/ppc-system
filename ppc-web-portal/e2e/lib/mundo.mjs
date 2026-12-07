// Mundo simulado para probar el portal sin servidores: un Keycloak y una nube
// (OpenRemote) de mentira, atendidos desde el propio navegador de la prueba.
//
// El portal se levanta apuntando a estas direcciones (ver correr.mjs); acá se
// interceptan y se contesta lo que contestarían los servidores de verdad.
// Cada prueba maneja el mundo a mano: mata la sesión, corta la red, etc.
//
// Son las mismas direcciones donde la prueba de grupos levanta servidores de
// verdad (e2e/lib/servidores.mjs): así un mismo portal sirve para todas. Acá
// no hace falta que haya nada escuchando.
export const PUERTO_NUBE = Number(process.env.PUERTO_NUBE ?? 4455);
export const NUBE = `http://localhost:${PUERTO_NUBE}`;
export const IDP = `${NUBE}/auth/realms/ppc`;
export const OR_API = `${NUBE}/api/ppc`;
export const CLIENT_ID = 'ppc-portal';
export const SUB = 'usuario-de-prueba';
export const DEVICE_ID = 'AABBCCDDEEFF';

const b64 = (object) => Buffer.from(JSON.stringify(object)).toString('base64url');

export function createWorld() {
  const world = {
    // ── Keycloak ──
    tokenLifetime: 60,        // segundos de vida de cada token
    sessionAlive: true,       // false: el refresh contesta invalid_grant
    ssoCookie: true,          // true: /auth vuelve solo; false: muestra el formulario
    reviveOnLogin: true,      // false: ni ingresando de nuevo se arregla la sesión
    network: true,            // false: Keycloak y la nube no contestan (sin red)
    tokenStatus: 200,         // otro valor: el endpoint de token falla con ese estado
    tokens: new Map(),        // access_token -> vence (ms)
    counter: 0,
    tokenCalls: [],           // { at, grant, result }
    authorizeCalls: 0,
    logoutCalls: 0,
    // ── Nube ──
    cloudStatus: 200,         // otro valor: la API falla con ese estado
    rejectNextQuery: 0,       // cuántas consultas rechazar con 401 aunque el token sirva
    queries: [],              // { at, status }
    board: { online: true, outputs: [false, false, false, false], lph: 4, drippers: 6, total: 0, startedAt: 0, last: null },
    writes: [],               // [nombre, valor]
    linkCalls: [],
    // Los grupos de la cuenta. Uno solo y sin nadie más: «Mis placas» se ve sin encabezados
    groups: [{ id: '0f2b6c1e-5a7d-4e3b-9c1a-2d4f6a8b0c1e', name: 'Placas de Prueba', role: 'owner', members: 1, boards: ['asset-prueba'] }],
    groupsStatus: 200,        // otro valor: el servidor del portal falla al pedir los grupos
    history: null,            // (atributo, consulta) => puntos; lo pone la prueba de historial
    historyStatus: 200,       // otro valor: las consultas del historial fallan con ese estado
  };

  world.issue = () => {
    world.counter += 1;
    const access = `token-${world.counter}`;
    world.tokens.set(access, Date.now() + world.tokenLifetime * 1000);
    const now = Math.floor(Date.now() / 1000);
    return {
      access_token: access,
      refresh_token: `refresh-${world.counter}`,
      id_token: `${b64({ alg: 'none' })}.${b64({
        sub: SUB, iss: IDP, aud: CLIENT_ID, iat: now, exp: now + world.tokenLifetime, given_name: 'Prueba', email: 'prueba@ejemplo.test',
      })}.firma`,
      token_type: 'Bearer',
      scope: 'openid profile email',
      expires_in: world.tokenLifetime,
    };
  };
  world.tokenValid = (header) => {
    const token = (header ?? '').replace(/^Bearer /, '');
    return (world.tokens.get(token) ?? 0) > Date.now();
  };
  // Vence ya todos los tokens emitidos (como si hubiera pasado el tiempo)
  world.expireTokens = () => {
    for (const key of world.tokens.keys()) world.tokens.set(key, 0);
  };
  world.renewals = (sinceMs = 0) => world.tokenCalls.filter((c) => c.grant === 'refresh_token' && c.at >= sinceMs);

  // ── La placa simulada: hace lo mismo que la real ──
  const board = world.board;
  const finish = (result, elapsed) => {
    board.last = { planned: board.total, elapsed: Math.round(elapsed), result, at: Math.floor(board.startedAt / 1000) };
    board.total = 0;
    board.outputs[0] = false;
  };
  const tick = () => {
    if (board.total > 0 && (Date.now() - board.startedAt) / 1000 >= board.total) finish('ok', board.total);
  };
  world.write = (name, value) => {
    world.writes.push([name, value]);
    if (!board.online) return;
    const output = /^output(\d)$/.exec(name);
    if (output) {
      board.outputs[Number(output[1])] = value;
      if (output[1] === '0' && !value && board.total > 0) finish('interrupted', (Date.now() - board.startedAt) / 1000);
    }
    if (name === 'irrigation0Lph' && value >= 0.1 && value <= 100) board.lph = value;
    if (name === 'irrigation0Drippers' && value >= 1 && value <= 1000) board.drippers = value;
    let seconds = null;
    if (name === 'irrigation0Seconds') seconds = value;
    if (name === 'irrigation0Ml') seconds = Math.max(1, Math.round((value * 3.6) / board.lph));
    if (seconds === 0 && board.total > 0) finish('stopped', (Date.now() - board.startedAt) / 1000);
    else if (seconds > 0 && seconds <= 3600 && board.total === 0 && !board.outputs[0]) {
      board.total = seconds;
      board.startedAt = Date.now();
      board.outputs[0] = true;
    }
  };
  world.assets = () => {
    tick();
    const now = Date.now();
    const a = (value) => ({ value, timestamp: now });
    const remaining = board.total > 0 ? Math.max(0, Math.ceil(board.total - (now - board.startedAt) / 1000)) : 0;
    const attributes = {
      deviceId: a(DEVICE_ID), deviceType: a('full'), online: a(board.online),
      temperature: a(24.8), humidity: a(47), vpd: a(1.64), stage: a('DangerHigh'), sensorOk: a(true),
      probeTemperature: a(21.3), probeOk: a(true),
      output0: a(board.outputs[0]), output1: a(board.outputs[1]), output2: a(board.outputs[2]), output3: a(board.outputs[3]),
      irrigation0Seconds: a(board.total), irrigation0Ml: a(null), irrigation0Remaining: a(remaining),
      irrigation0Lph: a(board.lph), irrigation0Drippers: a(board.drippers),
      irrigation0LastPlanned: a(board.last?.planned ?? 0), irrigation0LastElapsed: a(board.last?.elapsed ?? 0),
      irrigation0LastResult: a(board.last?.result ?? 'none'), irrigation0LastAt: a(board.last?.at ?? 0),
      ...(world.extraAttributes?.(a) ?? {}),
    };
    for (const [name, attribute] of Object.entries(attributes)) attribute.name = name;
    return [{ id: 'asset-prueba', name: 'Riego de prueba', type: 'ThingAsset', createdOn: now - 86400000, attributes }];
  };

  // ── Rutas ──
  world.install = async (context, base) => {
    await context.route(`${IDP}/**`, async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname.endsWith('/.well-known/openid-configuration')) {
        return route.fulfill({
          json: {
            issuer: IDP,
            authorization_endpoint: `${IDP}/protocol/openid-connect/auth`,
            token_endpoint: `${IDP}/protocol/openid-connect/token`,
            end_session_endpoint: `${IDP}/protocol/openid-connect/logout`,
            jwks_uri: `${IDP}/protocol/openid-connect/certs`,
          },
        });
      }
      if (!world.network) return route.abort('internetdisconnected');
      if (url.pathname.endsWith('/auth')) {
        world.authorizeCalls += 1;
        const back = `${url.searchParams.get('redirect_uri')}?code=codigo-${world.authorizeCalls}&state=${url.searchParams.get('state')}`;
        // Con la sesión de Keycloak viva vuelve solo; si no, pide ingresar
        if (world.ssoCookie) return route.fulfill({ status: 302, headers: { location: back } });
        return route.fulfill({
          contentType: 'text/html',
          body: `<title>Ingreso</title><h1>Ingreso de prueba</h1><a id="entrar" href="${back}">Entrar</a>`,
        });
      }
      if (url.pathname.endsWith('/token')) {
        const form = new URLSearchParams(request.postData() ?? '');
        const grant = form.get('grant_type');
        const call = { at: Date.now(), grant, result: 'ok' };
        world.tokenCalls.push(call);
        if (world.tokenStatus !== 200) {
          call.result = String(world.tokenStatus);
          return route.fulfill({ status: world.tokenStatus, contentType: 'text/html', body: '<h1>Bad Gateway</h1>' });
        }
        if (grant === 'refresh_token' && !world.sessionAlive) {
          call.result = 'invalid_grant';
          return route.fulfill({ status: 400, json: { error: 'invalid_grant', error_description: 'Session not active' } });
        }
        if (grant === 'authorization_code' && world.reviveOnLogin) {
          world.sessionAlive = true;
          world.ssoCookie = true;
        }
        return route.fulfill({ json: world.issue() });
      }
      if (url.pathname.endsWith('/logout')) {
        world.logoutCalls += 1;
        world.sessionAlive = false;
        world.ssoCookie = false;
        return route.fulfill({ status: 302, headers: { location: url.searchParams.get('post_logout_redirect_uri') ?? `${base}/` } });
      }
      if (url.pathname.endsWith('/certs')) return route.fulfill({ json: { keys: [] } });
      return route.fulfill({ status: 404, body: '' });
    });

    await context.route(`${OR_API}/**`, async (route) => {
      const request = route.request();
      const url = request.url();
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204 });
      if (!world.network) return route.abort('internetdisconnected');
      const answer = (status, json) => {
        if (url.includes('/asset/query')) world.queries.push({ at: Date.now(), status });
        return route.fulfill({ status, json, headers: { 'access-control-allow-origin': '*' } });
      };
      if (world.cloudStatus !== 200) return answer(world.cloudStatus, {});
      if (!world.tokenValid(request.headers().authorization)) return answer(401, {});
      if (url.includes('/asset/query')) {
        if (world.rejectNextQuery > 0) {
          world.rejectNextQuery -= 1;
          return answer(401, {});
        }
        return answer(200, world.assets());
      }
      const attribute = /\/asset\/[^/]+\/attribute\/([^/?]+)/.exec(url);
      if (attribute && request.method() === 'PUT') {
        world.write(decodeURIComponent(attribute[1]), JSON.parse(request.postData()));
        return answer(200, {});
      }
      const datapoint = /\/asset\/datapoint\/[^/]+\/([^/?]+)/.exec(url);
      if (datapoint && request.method() === 'POST' && world.history) {
        if (world.historyStatus !== 200) return answer(world.historyStatus, {});
        return answer(200, world.history(decodeURIComponent(datapoint[1]), JSON.parse(request.postData())));
      }
      return answer(404, {});
    });

    // El servidor del portal (grupos)
    await context.route(`${base}/api/groups**`, async (route) => {
      const request = route.request();
      if (!world.tokenValid(request.headers().authorization)) {
        return route.fulfill({ status: 401, json: { error: 'Tu sesión venció, volvé a ingresar.' } });
      }
      if (world.groupsStatus !== 200) return route.fulfill({ status: world.groupsStatus, json: { error: 'No se pudo completar.' } });
      if (request.method() === 'GET' && new URL(request.url()).pathname === '/api/groups') {
        return route.fulfill({ json: { groups: world.groups } });
      }
      return route.fulfill({ status: 404, json: { error: 'No está simulado.' } });
    });

    // El servidor del portal (vincular / desvincular)
    await context.route(`${base}/api/devices/link`, async (route) => {
      const request = route.request();
      world.linkCalls.push({ method: request.method(), body: JSON.parse(request.postData() ?? '{}') });
      if (!world.tokenValid(request.headers().authorization)) {
        return route.fulfill({ status: 401, json: { error: 'Tu sesión venció, volvé a ingresar.' } });
      }
      return route.fulfill({ status: world.linkStatus ?? 200, json: world.linkStatus ? { error: 'No se pudo desvincular.' } : { name: 'Riego de prueba' } });
    });
  };

  return world;
}

// ── Utilidades de las pruebas ──
// Los escenarios corren a la vez: cada uno junta sus líneas y las muestra al final
export function reporter(title) {
  const results = [];
  const lines = [];
  return {
    check(name, ok, detail = '') {
      results.push(Boolean(ok));
      lines.push(`${ok ? '  ok    ' : '  FALLA '}${name}${detail ? `  [${detail}]` : ''}`);
    },
    summary() {
      console.log(`\n== ${title}\n${lines.join('\n')}`);
      return { passed: results.filter(Boolean).length, total: results.length };
    },
  };
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Espera hasta que la condición se cumpla; devuelve si se cumplió
export async function until(condition, timeoutMs = 10000, stepMs = 100) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    try {
      if (await condition()) return true;
    } catch { /* la página estaba navegando: se prueba de nuevo */ }
    if (Date.now() > end) return false;
    await sleep(stepMs);
  }
}

// Entra al portal: /devices sin sesión lleva al ingreso simulado y vuelve
export async function signIn(page, base, path = '/devices') {
  await page.goto(base + path, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.getByRole('heading', { name: 'Mis placas' }).waitFor({ timeout: 90000 });
  await page.getByText('Riego de prueba').first().waitFor({ timeout: 30000 });
}

export const alerts = async (page) =>
  (await page.locator('[role=alert], [role=alertdialog]').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean);
