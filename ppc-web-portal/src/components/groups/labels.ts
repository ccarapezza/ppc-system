// Cómo se nombran las cosas de los grupos en pantalla.
import type { Role } from '@/contexts/GroupContext';

export const ROLE_LABEL: Record<Role, string> = { owner: 'Dueño', member: 'Miembro' };

// Lo que puede hacer cada rol, dicho a quien lo va a tener
export const ROLE_CAN: Record<Role, string> = {
  member: 'Ve las placas del grupo y las maneja: salidas, riego y ajustes.',
  owner: 'Además de ver y manejar las placas, invita y quita personas, y vincula o desvincula placas.',
};

export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const dayMonth = new Intl.DateTimeFormat('es-AR', { day: 'numeric', month: 'long' });

// "14 de diciembre"
export function dayLabel(iso: string): string {
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? dayMonth.format(date) : '—';
}

// El link de una invitación. El token va después del #: esa parte no viaja al
// servidor al abrir la página, así que no queda en ningún registro.
export const invitationLink = (token: string) => `${window.location.origin}/invitacion#${token}`;
