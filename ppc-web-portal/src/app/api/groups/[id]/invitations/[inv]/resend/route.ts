// Manda de nuevo una invitación pendiente (también si venció). Sólo los dueños.
//   POST -> emite un link nuevo, y el anterior deja de servir
import { withGroups } from '@/lib/server/http';

export const dynamic = 'force-dynamic';

export function POST(request: Request, { params }: { params: Promise<{ id: string; inv: string }> }) {
  return withGroups(request, async (person, groups) => {
    const { id, inv } = await params;
    return groups.resendInvitation(person, id, inv);
  }, 201);
}
