// Vinculación de placas por código.
//   POST   { code, groupId? } -> suma la placa cuyo código coincide a un grupo
//                                del que quien pide es dueño: el indicado, el
//                                único que tenga, o uno nuevo
//   DELETE { assetId }        -> la saca de su grupo (sólo dueños)
// La cuenta se identifica con su access token de Keycloak; las operaciones en
// OpenRemote las hace el usuario de servicio, con permisos mínimos.
import { GroupError } from '@/lib/server/groups/errors';
import { readBody, withGroups } from '@/lib/server/http';
import { findAssetByLinkCode } from '@/lib/server/openremoteLinker';
import { clientAddress, startAttempt } from '@/lib/server/rateLimit';

export const dynamic = 'force-dynamic';

// Mismo alfabeto que el firmware (sin I, O, 0 ni 1)
const CODE_PATTERN = /^[A-HJ-NP-Z2-9]{6}$/;

export function POST(request: Request) {
  return withGroups(request, async (person, groups) => {
    // El intento se anota antes de consultar el código (ver rateLimit.ts)
    const attempt = startAttempt(person.sub, clientAddress(request));
    if (!attempt) {
      throw new GroupError(429, 'too_many_attempts', 'Demasiados intentos fallidos. Probá de nuevo en unos minutos.');
    }
    const body = await readBody(request);
    const code = String(body.code ?? '').trim().toUpperCase();
    if (!CODE_PATTERN.test(code)) {
      throw new GroupError(400, 'bad_code', 'El código tiene 6 letras y números, como figura en la placa.');
    }
    let asset;
    try {
      asset = await findAssetByLinkCode(code);
    } catch (err) {
      attempt.forgive();  // falló la nube, no el código
      throw err;
    }
    if (!asset) {
      throw new GroupError(404, 'no_such_code', 'Código incorrecto o vencido. Revisalo en la placa: cambia cada 5 minutos.');
    }
    // El código era de una placa: lo que pase después no es un intento de adivinar
    attempt.forgive();
    const groupId = typeof body.groupId === 'string' && body.groupId ? body.groupId : undefined;
    const linked = await groups.linkBoard(person, asset.id, groupId);
    return { ok: true, assetId: asset.id, name: asset.name, groupId: linked.groupId };
  });
}

export function DELETE(request: Request) {
  return withGroups(request, async (person, groups) => {
    const body = await readBody(request);
    const assetId = typeof body.assetId === 'string' ? body.assetId : '';
    if (!assetId) throw new GroupError(400, 'no_board', 'Falta la placa a desvincular.');
    await groups.unlinkBoard(person, assetId);
    return { ok: true };
  });
}
