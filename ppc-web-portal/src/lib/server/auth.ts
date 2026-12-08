// Sólo servidor. Verifica el access token de Keycloak que manda el navegador.
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { config } from '@/lib/config';

const jwks = createRemoteJWKSet(new URL(`${config.oidcAuthority}/protocol/openid-connect/certs`));

export class AuthError extends Error {}

// La cuenta que hace el pedido, según su token
export interface AuthUser {
  // Id de la cuenta en Keycloak
  sub: string;
  email: string;
  name: string;
  givenName: string;
  // Keycloak comprobó que la persona lee esa casilla
  emailVerified: boolean;
}

const text = (value: unknown) => (typeof value === 'string' ? value : '');

// Devuelve la cuenta si el token es válido, del realm de los clientes, emitido
// para el portal y de acceso (no sirve el de identidad ni el de renovación).
export async function requireUser(request: Request): Promise<AuthUser> {
  const header = request.headers.get('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) throw new AuthError('Falta el token');

  let payload;
  try {
    // Unos segundos de margen: el reloj de este servidor y el de Keycloak no son el mismo
    ({ payload } = await jwtVerify(token, jwks, {
      issuer: config.oidcAuthority,
      algorithms: ['RS256'],
      requiredClaims: ['exp', 'sub'],
      clockTolerance: 10,
    }));
  } catch {
    throw new AuthError('Token inválido o vencido');
  }
  if (payload.azp !== config.oidcClientId || !payload.sub || payload.typ !== 'Bearer') {
    throw new AuthError('El token no fue emitido para el portal');
  }
  return {
    sub: payload.sub,
    // Tal cual viene: recortarlo haría pasar por igual a otra dirección un email
    // con un espacio raro adelante, que para Keycloak es otra cuenta
    email: text(payload.email),
    name: text(payload.name).trim(),
    givenName: text(payload.given_name).trim(),
    emailVerified: payload.email_verified === true,
  };
}
