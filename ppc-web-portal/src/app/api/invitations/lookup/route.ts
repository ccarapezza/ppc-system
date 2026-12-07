// Lo que se muestra al abrir el link de una invitación.
//   POST { token } -> en qué está, quién invita y a qué grupo
// No hace falta sesión (la persona todavía puede no tener cuenta) y no cambia
// nada: abrir el link no acepta. El token viaja en el cuerpo, nunca en la
// dirección, para que no quede en ningún registro.
import { GroupError } from '@/lib/server/groups/errors';
import { readBody, withGroupsOpen } from '@/lib/server/http';
import { allowRequest, clientAddress } from '@/lib/server/rateLimit';

export const dynamic = 'force-dynamic';

// Pedidos cada diez minutos, por cuenta si hay sesión y por red si no. El token
// tiene 256 bits, no se adivina: el tope es para que nadie use esta ruta, que
// no pide sesión, para cargar la base. No hay un tope en total: con eso
// cualquiera podría dejar la página de invitaciones cerrada para todos.
const MAX = 60;

export function POST(request: Request) {
  return withGroupsOpen(request, async (person, groups) => {
    const allowed = person
      ? allowRequest('invitacion:cuenta', person.sub, MAX)
      : allowRequest('invitacion:red', clientAddress(request), MAX);
    if (!allowed) {
      throw new GroupError(429, 'too_many_requests', 'Hay demasiados pedidos. Probá de nuevo en unos minutos.');
    }
    const { token } = await readBody(request);
    return { invitation: await groups.lookupInvitation(token, person) };
  });
}
