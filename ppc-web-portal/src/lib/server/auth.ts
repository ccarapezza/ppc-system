// Sólo servidor. Verifica el access token de Keycloak que manda el navegador.
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { config } from '@/lib/config';

const jwks = createRemoteJWKSet(new URL(`${config.oidcAuthority}/protocol/openid-connect/certs`));

export class AuthError extends Error {}

// Devuelve el id (sub) del usuario si el token es válido, del realm de los
// clientes y emitido para el portal.
export async function requireUser(request: Request): Promise<string> {
  const header = request.headers.get('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) throw new AuthError('Falta el token');

  let payload;
  try {
    ({ payload } = await jwtVerify(token, jwks, { issuer: config.oidcAuthority }));
  } catch {
    throw new AuthError('Token inválido o vencido');
  }
  if (payload.azp !== config.oidcClientId || !payload.sub) {
    throw new AuthError('El token no fue emitido para el portal');
  }
  return payload.sub;
}
