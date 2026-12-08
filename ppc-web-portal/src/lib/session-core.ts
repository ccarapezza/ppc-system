// Reglas de la sesión del portal, sin navegador ni librerías: se prueban con
// `npm test` (test/session-core.test.mjs). Este archivo no importa nada.

export type RenewFailure = 'expired' | 'transient';

// Respuestas de Keycloak que no se arreglan reintentando: hay que ingresar de nuevo
const TERMINAL_ERRORS = new Set([
  'invalid_grant', 'invalid_client', 'unauthorized_client', 'invalid_token', 'login_required', 'interaction_required',
]);

// Por qué falló una renovación del token. Sólo una respuesta de Keycloak que
// dice que la sesión ya no existe cuenta como vencida; un corte de red, un
// timeout o un 5xx son pasajeros y se reintentan.
export function classifyRenewError(err: unknown): RenewFailure {
  const e = err as { name?: unknown; error?: unknown } | null | undefined;
  if (e && e.name === 'ErrorResponse' && typeof e.error === 'string' && TERMINAL_ERRORS.has(e.error)) return 'expired';
  return 'transient';
}

// Espera antes del próximo intento: 1 s, 2 s, 4 s… hasta 30 s
export function backoffMs(failures: number): number {
  return Math.min(30000, 1000 * 2 ** Math.max(0, Math.min(failures, 10) - 1));
}

// Segundos de vida que le quedan a un token (expires_at viene en segundos)
export function secondsLeft(expiresAt: number | undefined, nowMs: number): number {
  return expiresAt === undefined ? Infinity : expiresAt - nowMs / 1000;
}

// Adónde volver después de ingresar. Sólo páginas propias del portal: nunca
// una dirección que venga de afuera. La de la invitación va sola, sin nada
// más: su token no viaja en la dirección (ver components/groups/InvitationView).
export function sanitizeReturnTo(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return /^\/devices(\?[^#\\\s]*)?$/.test(value) || value === INVITATION_PATH ? value : null;
}

export const INVITATION_PATH = '/invitacion';
// Donde queda guardado en este navegador el link de la invitación que se abrió
export const INVITATION_TOKEN_KEY = 'ppc.invitacion';

// El token de una invitación, tal como llega después del # del link
export function invitationToken(hash: unknown): string | null {
  if (typeof hash !== 'string') return null;
  const token = hash.replace(/^#/, '');
  return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}

export const AUTO_REDIRECT_WINDOW_MS = 5 * 60 * 1000;
export const AUTO_REDIRECT_MAX = 2;

// Tope de redirecciones automáticas al ingreso, para no entrar en un bucle si
// el ingreso falla una y otra vez. `previous` son los momentos de las
// anteriores; devuelve si se puede hacer otra y la lista a guardar.
export function allowAutoRedirect(previous: unknown, nowMs: number): { allowed: boolean; next: number[] } {
  const stamps = Array.isArray(previous) ? previous : [];
  const recent = stamps.filter(
    (t): t is number => typeof t === 'number' && Number.isFinite(t) && t <= nowMs && nowMs - t < AUTO_REDIRECT_WINDOW_MS,
  );
  if (recent.length >= AUTO_REDIRECT_MAX) return { allowed: false, next: recent };
  return { allowed: true, next: [...recent, nowMs] };
}
