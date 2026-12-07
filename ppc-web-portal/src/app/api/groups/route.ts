// Grupos de quien pide.
//   GET            -> sus grupos: rol, cantidad de personas y placas
//   POST { name }  -> crea un grupo; quien lo crea queda dueño
import { readBody, withGroups } from '@/lib/server/http';

export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return withGroups(request, async (person, groups) => ({ groups: await groups.listGroups(person) }));
}

export function POST(request: Request) {
  return withGroups(request, async (person, groups) => {
    const { name } = await readBody(request);
    return { group: await groups.createGroup(person, name) };
  }, 201);
}
