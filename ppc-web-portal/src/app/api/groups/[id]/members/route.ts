// Personas de un grupo. Las ve cualquiera del grupo; el email, sólo los dueños.
import { withGroups } from '@/lib/server/http';

export const dynamic = 'force-dynamic';

export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withGroups(request, async (person, groups) => {
    const { id } = await params;
    return { members: await groups.listMembers(person, id) };
  });
}
