// Reglas de los grupos: quién puede qué, cuánto de cada cosa y cómo se
// escriben los nombres. Sin dependencias: se prueba con `npm test`.

export type Role = 'owner' | 'member';
export const ROLES: readonly Role[] = ['owner', 'member'];

export function isRole(value: unknown): value is Role {
  return value === 'owner' || value === 'member';
}

// Con qué rol se puede invitar. Si Keycloak no verifica los emails de las
// cuentas, sólo como miembro: si el link de alguien que todavía no tiene cuenta
// cae en otras manos, esa persona puede registrarse con ese email y entrar.
// Como miembro, la dueña la ve en el grupo y la quita; como dueño podría
// quitarla a ella y quedarse con las placas. A quien ya entró se lo pasa a
// dueño desde el grupo. Con los emails verificados, el link sólo le sirve a
// quien lee esa casilla, y se puede invitar con cualquiera de los dos roles.
export function invitableRoles(verifiedEmails: boolean): readonly Role[] {
  return verifiedEmails ? ['member', 'owner'] : ['member'];
}

export const LIMITS = {
  // Letras de un nombre de grupo
  nameLength: 60,
  // Grupos de los que una persona puede ser dueña
  ownedGroups: 20,
  // Personas en un grupo
  members: 50,
  // Placas en un grupo
  boards: 100,
  // Invitaciones en pie (sin usar ni vencer) en un grupo
  pendingInvitations: 20,
  // Invitaciones que una persona puede mandar por hora, contando reenvíos
  invitationsPerHour: 10,
  // Y las que salen de un mismo grupo por hora, entre todos sus dueños
  groupInvitationsPerHour: 30,
  // Días que sirve el link de una invitación
  invitationDays: 7,
} as const;

// Lo que distingue a un dueño de un miembro. Ver las placas, manejarlas y ver
// quiénes están lo puede cualquiera del grupo.
export type OwnerAction =
  | 'seeEmails'       // el email de cada persona y las invitaciones pendientes
  | 'invite'          // invitar, reenviar y anular
  | 'manageMembers'   // quitar personas y cambiar roles
  | 'manageBoards'    // vincular, mover y desvincular placas
  | 'manageGroup';    // renombrar y eliminar

const OWNER_ACTIONS: readonly string[] = ['seeEmails', 'invite', 'manageMembers', 'manageBoards', 'manageGroup'];

export function can(role: Role, action: OwnerAction): boolean {
  return role === 'owner' && OWNER_ACTIONS.includes(action);
}

// Un grupo tiene siempre al menos un dueño: el último no puede irse ni
// bajarse el rol. `owners` es cuántos dueños tiene hoy el grupo.
export function canLeave(role: Role, owners: number): boolean {
  return role !== 'owner' || owners > 1;
}

export function canChangeRole(current: Role, next: Role, owners: number): boolean {
  return current === next || current !== 'owner' || owners > 1;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

// Nombre tal como se guarda: sin caracteres de control, espacios de más ni
// nada que parezca un link o una etiqueta (los nombres viajan en el correo de
// invitación). null si no sirve.
export function cleanName(raw: unknown, maxLength: number = LIMITS.nameLength): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim();
  if (name.length === 0 || [...name].length > maxLength) return null;
  if (/[<>]/.test(name) || /https?:|www\.|:\/\//i.test(name)) return null;
  // Ni algo con forma de dominio (ejemplo.com/ingreso): el correo lo vuelve link
  if (/[\p{L}\p{N}]\.\p{L}{2,}/u.test(name)) return null;
  return name;
}

// Nombre de la persona para mostrar: el de pila, o lo que haya antes de la
// arroba si la cuenta no tiene nombre. Nunca el email entero.
export function displayName(person: { givenName?: string; name?: string; email?: string }): string {
  const candidates = [person.givenName, person.name, person.email?.split('@')[0].replace(/[._]+/g, ' ')];
  for (const candidate of candidates) {
    const clean = cleanName(candidate, 40);
    if (clean) return clean;
  }
  return '';
}

// Nombre del grupo que se crea solo con la primera placa
export function defaultGroupName(personName: string): string {
  const name = cleanName(personName, 40);
  return name ? `Placas de ${name}` : 'Mis placas';
}

// ── Invitaciones ────────────────────────────────────────────────────────────

const EMAIL_LOCAL = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;
const EMAIL_DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

// Email tal como se guarda y se compara: en minúsculas (así los guarda
// Keycloak). null si no tiene forma de email.
// No recorta ni acepta nada fuera de ASCII, y lo mira antes de pasar a
// minúsculas. Para Keycloak, un email con un espacio raro adelante es otra
// cuenta, y hay letras de otros alfabetos que en minúscula dan una letra común
// (el signo kelvin da «k»): acá no pueden pasar por la dirección invitada.
// Lo que alguien escribe a mano se recorta antes de llamar (typedEmail).
export function cleanEmail(raw: unknown): string | null {
  if (typeof raw !== 'string' || !/^[\x21-\x7e]+$/.test(raw)) return null;
  const email = raw.toLowerCase();
  if (email.length < 6 || email.length > 254) return null;
  const at = email.lastIndexOf('@');
  if (at < 1) return null;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (local.length > 64 || !EMAIL_LOCAL.test(local) || !EMAIL_DOMAIN.test(domain)) return null;
  return email;
}

// El email que alguien escribió en un formulario: se le perdonan los espacios
// de alrededor
export function typedEmail(raw: unknown): string | null {
  return typeof raw === 'string' ? cleanEmail(raw.trim()) : null;
}

// Los dos son el mismo email (y son emails)
export function sameEmail(a: unknown, b: unknown): boolean {
  const left = cleanEmail(a);
  return left !== null && left === cleanEmail(b);
}
