// Invitaciones de un grupo. Sólo sus dueños.
//   GET                   -> las pendientes, y si el portal manda correo
//   POST { email, role }  -> invita: devuelve el token del link, por única vez
import { readBody, withGroups } from '@/lib/server/http';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Context) {
  return withGroups(request, async (person, groups) => {
    const { id } = await params;
    return groups.listInvitations(person, id);
  });
}

export function POST(request: Request, { params }: Context) {
  return withGroups(request, async (person, groups) => {
    const { id } = await params;
    const { email, role } = await readBody(request);
    return groups.invite(person, id, email, role);
  }, 201);
}
