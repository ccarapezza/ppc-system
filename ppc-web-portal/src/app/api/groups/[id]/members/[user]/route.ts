// Una persona de un grupo.
//   PATCH { role } -> le cambia el rol (dueños)
//   DELETE         -> la quita (dueños) o, si es quien pide, sale del grupo
import { readBody, withGroups } from '@/lib/server/http';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string; user: string }> };

export function PATCH(request: Request, { params }: Context) {
  return withGroups(request, async (person, groups) => {
    const { id, user } = await params;
    const { role } = await readBody(request);
    await groups.setMemberRole(person, id, user, role);
    return { ok: true };
  });
}

export function DELETE(request: Request, { params }: Context) {
  return withGroups(request, async (person, groups) => {
    const { id, user } = await params;
    await groups.removeMember(person, id, user);
    return { ok: true };
  });
}
