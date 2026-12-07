// Una invitación pendiente. Sólo los dueños del grupo.
//   DELETE -> la anula: su link deja de servir
import { withGroups } from '@/lib/server/http';

export const dynamic = 'force-dynamic';

export function DELETE(request: Request, { params }: { params: Promise<{ id: string; inv: string }> }) {
  return withGroups(request, async (person, groups) => {
    const { id, inv } = await params;
    await groups.revokeInvitation(person, id, inv);
    return { ok: true };
  });
}
