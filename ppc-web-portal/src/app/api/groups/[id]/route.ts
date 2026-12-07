// Un grupo. Sólo sus dueños.
//   PATCH { name } -> lo renombra
//   DELETE         -> lo elimina (sin placas)
import { readBody, withGroups } from '@/lib/server/http';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export function PATCH(request: Request, { params }: Context) {
  return withGroups(request, async (person, groups) => {
    const { id } = await params;
    const { name } = await readBody(request);
    return { group: await groups.renameGroup(person, id, name) };
  });
}

export function DELETE(request: Request, { params }: Context) {
  return withGroups(request, async (person, groups) => {
    const { id } = await params;
    await groups.deleteGroup(person, id);
    return { ok: true };
  });
}
