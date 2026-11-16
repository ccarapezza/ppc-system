// Sólo servidor. Operaciones de vinculación placa-usuario en OpenRemote con
// el usuario de servicio "ppc-linker" (lo crea infra/openremote/poc/setup_keycloak.py).
// Ese usuario puede buscar assets y administrar vínculos, pero no escribir
// atributos ni reglas: aunque se filtrara, no sirve para controlar placas.
import { config } from '@/lib/config';

const OR_URL = (process.env.OR_URL ?? 'https://localhost').replace(/\/+$/, '');
const REALM = config.orRealm;
const CLIENT_ID = process.env.OR_LINKER_CLIENT_ID ?? 'ppc-linker';
const CLIENT_SECRET = process.env.OR_LINKER_CLIENT_SECRET ?? '';

export class LinkerError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

let cachedToken: { value: string; expiresAt: number } | null = null;

async function serviceToken(): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expiresAt) return cachedToken.value;
  if (!CLIENT_SECRET) throw new LinkerError(500, 'Falta OR_LINKER_CLIENT_SECRET en el entorno del portal');
  const res = await fetch(`${OR_URL}/auth/realms/${REALM}/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials', client_id: CLIENT_ID, client_secret: CLIENT_SECRET,
    }),
    cache: 'no-store',
  });
  if (!res.ok) throw new LinkerError(res.status, `Token de servicio: HTTP ${res.status}`);
  const data = await res.json();
  cachedToken = { value: data.access_token, expiresAt: Date.now() + (data.expires_in - 30) * 1000 };
  return cachedToken.value;
}

async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${OR_URL}/api/${REALM}${path}`, {
    method,
    headers: { Authorization: `Bearer ${await serviceToken()}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  if (!res.ok) throw new LinkerError(res.status, `OpenRemote ${method} ${path}: HTTP ${res.status}`);
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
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

export async function linkAsset(userId: string, assetId: string) {
  await api('POST', '/asset/user/link', [{ id: { realm: REALM, userId, assetId } }]);
}

export async function unlinkAsset(userId: string, assetId: string) {
  await api('DELETE', `/asset/user/link/${REALM}/${encodeURIComponent(userId)}/${encodeURIComponent(assetId)}`);
}
