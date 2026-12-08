// Servidores de verdad para la prueba de grupos: un Keycloak y un OpenRemote
// simulados que atienden por HTTP en esta PC, y un PostgreSQL desechable.
//
// A diferencia del mundo de mundo.mjs (que contesta dentro del navegador),
// acá los pedidos llegan a las rutas reales del servidor del portal, que a su
// vez verifica los tokens contra este Keycloak y maneja los vínculos en este
// OpenRemote, como en producción. Los dos van en el mismo puerto, igual que
// allá: /auth es Keycloak y /api es OpenRemote.
//
// Con `mail` se suma un servidor de correo de prueba (Mailpit, en Docker) y el
// portal queda configurado para mandar por él: nada sale de esta PC. Con
// correo, este Keycloak además verifica los emails como el de producción con
// setup_keycloak.py: una cuenta nueva o sin verificar ve «Verificá tu email»
// antes de volver al portal, y el link «del correo» está en esa pantalla
// (#link-del-correo), para abrirlo en otra pestaña.
import { decodeJwt } from 'jose';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { startMailpit } from '../../test/db/mailpit.mjs';
import { startPostgres } from '../../test/db/postgres.mjs';
import { CLIENT_ID, startIdp } from './idp.mjs';
import { PUERTO_NUBE } from './mundo.mjs';

const LINKER_SECRET = 'secreto-de-prueba';
const REALM = '/auth/realms/ppc';
const OIDC = `${REALM}/protocol/openid-connect`;

const html = (res, status, title, body) => res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' })
  .end(`<!doctype html><html lang="es"><meta charset="utf-8"><title>${title}</title><body style="font-family:sans-serif;padding:2rem">${body}</body></html>`);
const json = (res, status, body) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
const escape = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

export const MAIL_FROM = 'PPC de prueba <invitaciones@ejemplo.test>';

// `mail`: con servidor de correo · `portalUrl`: la dirección del portal, que
// es la que llevan los links de los correos
export async function startServers({ mail = false, portalUrl } = {}) {
  const idp = await startIdp({ port: PUERTO_NUBE });
  const base = idp.issuer.slice(0, -REALM.length);

  // ── OpenRemote: placas y vínculos ─────────────────────────────────────────
  const SERVICE_TOKEN = `servicio-${randomUUID()}`;
  const boards = new Map();  // id del asset -> placa
  const links = new Set();   // "cuenta placa"
  const cloud = {
    down: false,             // true: no contesta nada (503)
    writes: [],              // [cuenta, placa, atributo, valor]
    addBoard({ name, code, deviceId = randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase() }) {
      const board = { id: randomUUID().replace(/-/g, '').slice(0, 22), name, code, deviceId, createdOn: Date.now() - 86_400_000 };
      boards.set(board.id, board);
      return board;
    },
    // Cuentas vinculadas a esa placa
    owners: (assetId) => [...links].filter((link) => link.endsWith(` ${assetId}`)).map((link) => link.split(' ')[0]).sort(),
    linked: (sub, assetId) => links.has(`${sub} ${assetId}`),
    link: (sub, assetId) => links.add(`${sub} ${assetId}`),
  };
  // ── Keycloak: cuentas, ingreso y registro ─────────────────────────────────
  const accounts = new Map();   // email -> cuenta
  const codes = new Map();      // código de un solo uso -> sub
  const refreshes = new Map();  // refresh token -> sub
  const bySub = (sub) => [...accounts.values()].find((account) => account.sub === sub);
  const tickets = new Map();    // link de verificación -> { sub, redirectUri, state }
  const keycloak = {
    authorizeCalls: [],         // { prompt, loginHint }
    // Verifica los emails (con correo, como producción). Se puede apagar para
    // simular una sesión de antes de activarla
    verifying: mail,
    // Crea una cuenta como si la persona ya se hubiera registrado (y verificado su email)
    addAccount({ email, givenName, family = 'Prueba', verified = true }) {
      const account = { sub: randomUUID(), email: email.toLowerCase(), givenName, name: `${givenName} ${family}`, verified };
      accounts.set(account.email, account);
      return account;
    },
    account: (email) => accounts.get(email.toLowerCase()),
    // Token de acceso de esa cuenta, para pedirle algo a la nube desde la prueba
    token: (account, options) => idp.mint(account, options),
  };

  const issue = async (account) => {
    const refresh = `renovar-${randomUUID()}`;
    refreshes.set(refresh, account.sub);
    const now = Math.floor(Date.now() / 1000);
    const plain = (object) => Buffer.from(JSON.stringify(object)).toString('base64url');
    return {
      access_token: await idp.mint(account),
      refresh_token: refresh,
      // La librería del navegador lee el id_token sin verificar su firma
      id_token: `${plain({ alg: 'none' })}.${plain({
        sub: account.sub, iss: idp.issuer, aud: CLIENT_ID, iat: now, exp: now + 300,
        email: account.email, email_verified: account.verified !== false, name: account.name, given_name: account.givenName,
      })}.firma`,
      token_type: 'Bearer',
      scope: 'openid profile email',
      expires_in: 300,
    };
  };
  const cookieOf = (req) => /(?:^|;\s*)sso=([^;]+)/.exec(req.headers.cookie ?? '')?.[1];
  const backTo = (res, redirectUri, state, sub) => {
    const code = `codigo-${randomUUID()}`;
    codes.set(code, sub);
    const target = new URL(redirectUri);
    target.searchParams.set('code', code);
    target.searchParams.set('state', state);
    res.writeHead(302, { Location: target.href, 'Set-Cookie': `sso=${sub}; Path=/auth; HttpOnly` }).end();
  };
  const form = (res, { create, email, redirectUri, state, problem }) => html(res, 200, create ? 'Registro de prueba' : 'Ingreso de prueba', `
    <h1>${create ? 'Crear cuenta' : 'Ingresar'}</h1>
    ${problem ? `<p role="alert">${escape(problem)}</p>` : ''}
    <form method="post" action="${OIDC}/auth/entrar">
      <input type="hidden" name="redirect_uri" value="${escape(redirectUri)}">
      <input type="hidden" name="state" value="${escape(state)}">
      <input type="hidden" name="modo" value="${create ? 'crear' : 'entrar'}">
      <p><label>Email <input name="email" type="email" value="${escape(email)}"></label></p>
      ${create ? '<p><label>Nombre <input name="nombre"></label></p>' : ''}
      <p><button type="submit">${create ? 'Registrarme' : 'Entrar'}</button></p>
    </form>`);
  // Lo que muestra Keycloak a una cuenta que tiene que verificar su email: le
  // manda un correo con un link que, al abrirlo, verifica y sigue el ingreso
  const verifyPage = (res, { account, redirectUri, state }) => {
    const ticket = `verificar-${randomUUID()}`;
    tickets.set(ticket, { sub: account.sub, redirectUri, state });
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Set-Cookie': `sso=${account.sub}; Path=/auth; HttpOnly` });
    res.end(`<!doctype html><html lang="es"><meta charset="utf-8"><title>Verificá tu email</title><body style="font-family:sans-serif;padding:2rem">
      <h1>Verificá tu email</h1>
      <p>Te mandamos un correo a ${escape(account.email)} con un link para verificarlo.</p>
      <p><a id="link-del-correo" href="${OIDC}/auth/verificar?t=${encodeURIComponent(ticket)}">(el link del correo)</a></p>`);
  };
  const needsVerifying = (account) => keycloak.verifying && account.verified === false;

  idp.handle(async (req, res, url) => {
    if (!url.pathname.startsWith(REALM)) return false;
    const path = url.pathname.slice(REALM.length);
    if (path === '/.well-known/openid-configuration') {
      json(res, 200, {
        issuer: idp.issuer,
        authorization_endpoint: `${base}${OIDC}/auth`,
        token_endpoint: `${base}${OIDC}/token`,
        end_session_endpoint: `${base}${OIDC}/logout`,
        jwks_uri: `${base}${OIDC}/certs`,
      });
      return true;
    }
    if (path === '/protocol/openid-connect/auth' && req.method === 'GET') {
      const prompt = url.searchParams.get('prompt');
      const loginHint = url.searchParams.get('login_hint') ?? '';
      keycloak.authorizeCalls.push({ prompt, loginHint });
      const redirectUri = url.searchParams.get('redirect_uri');
      const state = url.searchParams.get('state');
      // Con la sesión de Keycloak viva vuelve solo (o pide verificar el
      // email); si no, o si se pide la clave de nuevo, muestra la pantalla
      const sso = cookieOf(req);
      const live = prompt !== 'create' && prompt !== 'login' && sso && bySub(sso);
      if (live && needsVerifying(live)) verifyPage(res, { account: live, redirectUri, state });
      else if (live) backTo(res, redirectUri, state, sso);
      else form(res, { create: prompt === 'create', email: loginHint, redirectUri, state });
      return true;
    }
    if (path === '/protocol/openid-connect/auth/verificar' && req.method === 'GET') {
      const ticket = tickets.get(url.searchParams.get('t') ?? '');
      tickets.delete(url.searchParams.get('t') ?? '');
      const account = ticket && bySub(ticket.sub);
      if (!account) html(res, 400, 'Link vencido', '<h1>Este link ya no sirve</h1>');
      else {
        account.verified = true;
        backTo(res, ticket.redirectUri, ticket.state, account.sub);
      }
      return true;
    }
    if (path === '/protocol/openid-connect/auth/entrar' && req.method === 'POST') {
      const fields = new URLSearchParams(await readBody(req));
      const create = fields.get('modo') === 'crear';
      const email = (fields.get('email') ?? '').trim().toLowerCase();
      const again = (problem) => form(res, { create, email, redirectUri: fields.get('redirect_uri'), state: fields.get('state'), problem });
      let account = accounts.get(email);
      let problem = null;
      if (create && account) problem = 'Ya existe una cuenta con ese email.';
      else if (create && !email.includes('@')) problem = 'Escribí un email.';
      else if (!create && !account) problem = 'No hay una cuenta con ese email.';
      if (problem) {
        again(problem);
        return true;
      }
      account ??= keycloak.addAccount({
        email, givenName: (fields.get('nombre') ?? '').trim() || email.split('@')[0], verified: !keycloak.verifying,
      });
      if (needsVerifying(account)) verifyPage(res, { account, redirectUri: fields.get('redirect_uri'), state: fields.get('state') });
      else backTo(res, fields.get('redirect_uri'), fields.get('state'), account.sub);
      return true;
    }
    if (path === '/protocol/openid-connect/token' && req.method === 'POST') {
      const fields = new URLSearchParams(await readBody(req));
      const grant = fields.get('grant_type');
      if (grant === 'client_credentials') {
        if (cloud.down) json(res, 503, {});
        else if (fields.get('client_secret') !== LINKER_SECRET) json(res, 401, { error: 'unauthorized_client' });
        else json(res, 200, { access_token: SERVICE_TOKEN, expires_in: 300, token_type: 'Bearer' });
        return true;
      }
      const sub = grant === 'authorization_code' ? codes.get(fields.get('code')) : refreshes.get(fields.get('refresh_token'));
      if (grant === 'authorization_code') codes.delete(fields.get('code'));
      const account = sub && bySub(sub);
      if (account) json(res, 200, await issue(account));
      else json(res, 400, { error: 'invalid_grant' });
      return true;
    }
    if (path === '/protocol/openid-connect/logout') {
      const target = url.searchParams.get('post_logout_redirect_uri') ?? '/';
      res.writeHead(302, { Location: target, 'Set-Cookie': 'sso=; Path=/auth; Max-Age=0' }).end();
      return true;
    }
    return false;
  });

  // ── OpenRemote: lo que contesta ──────────────────────────────────────────
  const asset = (board) => {
    const now = Date.now();
    const attributes = {
      deviceId: board.deviceId, deviceType: 'thm', online: true,
      temperature: 24.8, humidity: 47, vpd: 1.24, stage: 'LateVeg', sensorOk: true,
    };
    return {
      id: board.id, name: board.name, type: 'ThingAsset', createdOn: board.createdOn,
      attributes: Object.fromEntries(Object.entries(attributes).map(([name, value]) => [name, { name, value, timestamp: now }])),
    };
  };
  // Quién pide: 'servicio', el id de una cuenta, o null si el token no sirve
  const caller = (req) => {
    const token = (req.headers.authorization ?? '').replace(/^Bearer /, '');
    if (token === SERVICE_TOKEN) return 'servicio';
    try {
      const claims = decodeJwt(token);
      return claims.iss === idp.issuer && claims.exp * 1000 > Date.now() && bySub(claims.sub) ? claims.sub : null;
    } catch {
      return null;
    }
  };

  // Lo que contesta la nube a un pedido: [estado, cuerpo]
  const answer = (who, method, path, url, body) => {
    if (path === '/asset/query' && method === 'POST') {
      if (who !== 'servicio') return [200, [...boards.values()].filter((b) => cloud.linked(who, b.id)).map(asset)];
      // El servidor del portal busca la placa por su código de vinculación
      const code = body?.attributes?.items?.[0]?.value?.value;
      const found = [...boards.values()].filter((b) => b.code && code && b.code.toLowerCase() === String(code).toLowerCase());
      return [200, found.map((b) => ({ id: b.id, name: b.name }))];
    }
    if (path === '/asset/user/link' && method === 'GET') {
      if (who !== 'servicio') return [403, {}];
      const assetId = url.searchParams.get('assetId');
      const list = [...links].map((link) => link.split(' ')).filter(([, a]) => !assetId || a === assetId);
      return [200, list.map(([userId, a]) => ({ id: { realm: 'ppc', userId, assetId: a }, assetName: boards.get(a)?.name }))];
    }
    if (path === '/asset/user/link' && method === 'POST') {
      // Como OpenRemote: una cuenta que no existe, 403
      if (who !== 'servicio' || !Array.isArray(body)) return [403, {}];
      if (body.some((item) => !bySub(item?.id?.userId) || !boards.has(item?.id?.assetId))) return [403, {}];
      for (const item of body) cloud.link(item.id.userId, item.id.assetId);
      return [204, null];
    }
    const unlink = /^\/asset\/user\/link\/ppc\/([^/]+)\/([^/]+)$/.exec(path);
    if (unlink && method === 'DELETE') {
      if (who !== 'servicio') return [403, {}];
      links.delete(`${decodeURIComponent(unlink[1])} ${decodeURIComponent(unlink[2])}`);
      return [204, null];
    }
    const write = /^\/asset\/([^/]+)\/attribute\/([^/]+)$/.exec(path);
    if (write && method === 'PUT') {
      const assetId = decodeURIComponent(write[1]);
      // Una cuenta escribe sólo en las placas que tiene vinculadas
      if (who === 'servicio' || !cloud.linked(who, assetId)) return [403, {}];
      cloud.writes.push([who, assetId, decodeURIComponent(write[2]), body]);
      return [200, {}];
    }
    return [404, {}];
  };

  idp.handle(async (req, res, url) => {
    if (!url.pathname.startsWith('/api/ppc/')) return false;
    const who = cloud.down ? null : caller(req);
    const body = ['POST', 'PUT'].includes(req.method) ? JSON.parse((await readBody(req)) || 'null') : null;
    const [status, result] = cloud.down ? [503, {}]
      : who ? answer(who, req.method, url.pathname.slice('/api/ppc'.length), url, body) : [401, {}];
    if (result === null) res.writeHead(status).end();
    else json(res, status, result);
    return true;
  });

  // ── La base del portal ────────────────────────────────────────────────────
  let database;
  try {
    database = await startPostgres(`ppc-portal-e2e-${process.pid}`);
  } catch (err) {
    await idp.stop();
    throw err;
  }
  let mailbox = null;
  if (mail) {
    try {
      mailbox = await startMailpit(`ppc-portal-e2e-mail-${process.pid}`);
    } catch (err) {
      database.stop();
      await idp.stop();
      throw err;
    }
  }
  const pool = new pg.Pool({ connectionString: database.url, max: 2 });

  return {
    base,
    keycloak,
    cloud,
    // Para dejar la base como haga falta (una invitación vencida) o mirarla
    sql: async (text, params) => (await pool.query(text, params)).rows,
    // Los correos que mandó el portal (null si se levantó sin correo)
    mail: mailbox,
    // Lo que el portal necesita en su entorno para hablar con todo esto
    env: {
      OR_URL: base,
      OR_LINKER_CLIENT_ID: 'ppc-linker',
      OR_LINKER_CLIENT_SECRET: LINKER_SECRET,
      DATABASE_URL: database.url,
      GROUPS_SYNC: 'apply',
      ...(mailbox ? {
        SMTP_HOST: '127.0.0.1',
        SMTP_PORT: String(mailbox.smtpPort),
        SMTP_SECURITY: 'none',
        MAIL_FROM,
        PORTAL_URL: portalUrl,
      } : {}),
    },
    async stop() {
      await pool.end().catch(() => undefined);
      database.stop();
      mailbox?.stop();
      await idp.stop();
    },
    // Lo que se puede hacer sin esperar (al salir del proceso)
    stopNow: () => {
      database.stop();
      mailbox?.stop();
    },
  };
}
