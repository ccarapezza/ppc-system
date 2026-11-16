// Vinculación de placas por código.
//   POST   { code }    -> vincula la placa cuyo código coincide al usuario
//   DELETE { assetId } -> desvincula una placa del usuario (sólo la propia)
// El usuario se identifica con su access token de Keycloak; las operaciones
// en OpenRemote las hace el usuario de servicio con permisos mínimos.
import { NextResponse } from 'next/server';
import { AuthError, requireUser } from '@/lib/server/auth';
import { assetOwners, findAssetByLinkCode, linkAsset, unlinkAsset } from '@/lib/server/openremoteLinker';
import { isBlocked, registerFailure } from '@/lib/server/rateLimit';

export const dynamic = 'force-dynamic';

// Mismo alfabeto que el firmware (sin I, O, 0 ni 1)
const CODE_PATTERN = /^[A-HJ-NP-Z2-9]{6}$/;

const json = (body: object, status = 200) => NextResponse.json(body, { status });

async function authenticate(request: Request): Promise<string | NextResponse> {
  try {
    return await requireUser(request);
  } catch (err) {
    if (err instanceof AuthError) return json({ error: 'Tu sesión venció, volvé a ingresar.' }, 401);
    throw err;
  }
}

export async function POST(request: Request) {
  const userId = await authenticate(request);
  if (typeof userId !== 'string') return userId;

  if (isBlocked(userId)) {
    return json({ error: 'Demasiados intentos fallidos. Probá de nuevo en unos minutos.' }, 429);
  }
  const body = await request.json().catch(() => ({}));
  const code = String(body?.code ?? '').trim().toUpperCase();
  if (!CODE_PATTERN.test(code)) {
    registerFailure(userId);
    return json({ error: 'El código tiene 6 letras y números, como figura en la placa.' }, 400);
  }

  try {
    const asset = await findAssetByLinkCode(code);
    if (!asset) {
      registerFailure(userId);
      return json({ error: 'Código incorrecto o vencido. Revisalo en la placa: cambia cada 5 minutos.' }, 404);
    }
    const owners = await assetOwners(asset.id);
    if (owners.some((owner) => owner !== userId)) {
      return json({ error: 'Esta placa ya está vinculada a otra cuenta.' }, 409);
    }
    if (!owners.includes(userId)) await linkAsset(userId, asset.id);
    return json({ ok: true, assetId: asset.id, name: asset.name });
  } catch (err) {
    console.error('[link] Error al vincular:', err);
    return json({ error: 'No se pudo vincular la placa. Probá de nuevo en un momento.' }, 502);
  }
}

export async function DELETE(request: Request) {
  const userId = await authenticate(request);
  if (typeof userId !== 'string') return userId;

  const body = await request.json().catch(() => ({}));
  const assetId = String(body?.assetId ?? '');
  if (!assetId) return json({ error: 'Falta la placa a desvincular.' }, 400);

  try {
    const owners = await assetOwners(assetId);
    if (!owners.includes(userId)) return json({ error: 'Esa placa no está vinculada a tu cuenta.' }, 404);
    await unlinkAsset(userId, assetId);
    return json({ ok: true });
  } catch (err) {
    console.error('[link] Error al desvincular:', err);
    return json({ error: 'No se pudo desvincular la placa. Probá de nuevo en un momento.' }, 502);
  }
}
