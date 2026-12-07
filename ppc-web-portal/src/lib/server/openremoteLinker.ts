// Sólo servidor. Operaciones de vinculación placa-usuario en OpenRemote con
// el usuario de servicio "ppc-linker" (lo crea infra/openremote/poc/setup_keycloak.py).
// Ese usuario puede buscar assets y administrar vínculos, pero no escribir
// atributos ni reglas: aunque se filtrara, no sirve para controlar placas.
import { config } from '@/lib/config';

const OR_URL = (process.env.OR_URL ?? 'https://localhost').replace(/\/+$/, '');
const REALM = config.orRealm;
const CLIENT_ID = process.env.OR_LINKER_CLIENT_ID ?? 'ppc-linker';
const CLIENT_SECRET = process.env.OR_LINKER_CLIENT_SECRET ?? '';
// Si OpenRemote no contesta en este tiempo, el pedido falla y se puede reintentar
const TIMEOUT_MS = 10_000;

// OpenRemote (o su Keycloak) no hizo lo pedido. `status` es el estado HTTP con
// que contestó; 0 si no contestó (sin red, o tardó más que TIMEOUT_MS).
export class LinkerError extends Error {
  // Para reconocerlo sin instanceof: el servidor puede cargar este módulo más de una vez
  readonly cloud = true;

  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

// fetch con el plazo de siempre; si no hay respuesta, un LinkerError con estado 0
async function request(url: string, init: RequestInit, what: string): Promise<Response> {
  try {
    return await fetch(url, { ...init, cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    throw new LinkerError(0, `${what}: sin respuesta (${err instanceof Error ? err.name : 'error'})`);
  }
}

let cachedToken: { value: string; expiresAt: number } | null = null;

async function serviceToken(): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expiresAt) return cachedToken.value;
  if (!CLIENT_SECRET) throw new LinkerError(500, 'Falta OR_LINKER_CLIENT_SECRET en el entorno del portal');
  const res = await request(`${OR_URL}/auth/realms/${REALM}/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials', client_id: CLIENT_ID, client_secret: CLIENT_SECRET,
    }),
  }, 'Token de servicio');
  // Sin token no se puede pedir nada: no es un rechazo de un pedido en particular
  if (!res.ok) throw new LinkerError(res.status >= 500 ? res.status : 502, `Token de servicio: HTTP ${res.status}`);
  const data = await res.json().catch(() => null);
  if (typeof data?.access_token !== 'string') throw new LinkerError(502, 'Token de servicio: respuesta sin token');
  const lifetime = typeof data.expires_in === 'number' ? data.expires_in : 60;
  cachedToken = { value: data.access_token, expiresAt: Date.now() + (lifetime - 30) * 1000 };
  return cachedToken.value;
}

async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const what = `OpenRemote ${method} ${path.split('?')[0]}`;
  const res = await request(`${OR_URL}/api/${REALM}${path}`, {
    method,
    headers: { Authorization: `Bearer ${await serviceToken()}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, what);
  if (res.status === 401) cachedToken = null;  // el próximo pedido saca un token nuevo
  if (!res.ok) throw new LinkerError(res.status, `${what}: HTTP ${res.status}`);
  try {
    const text = await res.text();
    return (text ? JSON.parse(text) : undefined) as T;
  } catch {
    throw new LinkerError(502, `${what}: respuesta ilegible`);
  }
}

export interface LinkableAsset {
  id: string;
  name: string;
}

// Placa cuyo código vigente (o el anterior) coincide. La placa los rota
// cada 5 minutos; si por azar dos coinciden, no se vincula ninguna.
export async function findAssetByLinkCode(code: string): Promise<LinkableAsset | null> {
  const matches = await api<LinkableAsset[]>('POST', '/asset/query', {
    realm: { name: REALM },
    types: ['ThingAsset'],
    select: { attributes: ['deviceId'] },
    attributes: {
      operator: 'OR',
      items: ['linkCode', 'linkCodePrevious'].map((name) => ({
        name: { predicateType: 'string', match: 'EXACT', value: name },
        value: { predicateType: 'string', match: 'EXACT', value: code, caseSensitive: false },
      })),
    },
  });
  return matches.length === 1 ? { id: matches[0].id, name: matches[0].name } : null;
}

// Usuarios vinculados a un asset
export async function assetOwners(assetId: string): Promise<string[]> {
  const links = await api<{ id: { userId: string } }[]>(
    'GET', `/asset/user/link?realm=${REALM}&assetId=${encodeURIComponent(assetId)}`,
  );
  return links.map((l) => l.id.userId);
}

// Todos los vínculos placa-cuenta del realm. (Filtrar por cuenta no se puede:
// OpenRemote 1.34 le contesta 403 a este usuario de servicio.)
export async function allLinks(): Promise<{ userId: string; assetId: string }[]> {
  const links = await api<{ id: { userId: string; assetId: string } }[]>('GET', `/asset/user/link?realm=${REALM}`);
  return links.map((l) => ({ userId: l.id.userId, assetId: l.id.assetId }));
}

export async function linkAsset(userId: string, assetId: string) {
  await api('POST', '/asset/user/link', [{ id: { realm: REALM, userId, assetId } }]);
}

export async function unlinkAsset(userId: string, assetId: string) {
  await api('DELETE', `/asset/user/link/${REALM}/${encodeURIComponent(userId)}/${encodeURIComponent(assetId)}`);
}
