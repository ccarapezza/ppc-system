// El token del link de una invitación. Sale del generador del sistema, viaja
// una sola vez (a quien invita y, por correo, a la persona invitada) y en la
// base queda sólo su hash.
import { createHash, randomBytes } from 'node:crypto';

// 32 bytes al azar, en base64 para direcciones: 43 letras, números, - y _
export const newToken = (): string => randomBytes(32).toString('base64url');

export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');

export function isToken(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
}
