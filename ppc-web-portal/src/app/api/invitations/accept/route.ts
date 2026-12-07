// Unirse a un grupo con el link de una invitación.
//   POST { token } -> la cuenta que pide queda en el grupo, si su email es el invitado
import { readBody, withGroups } from '@/lib/server/http';

export const dynamic = 'force-dynamic';

export function POST(request: Request) {
  return withGroups(request, async (person, groups) => {
    const { token } = await readBody(request);
    return { ok: true, ...(await groups.acceptInvitation(person, token)) };
  });
}
