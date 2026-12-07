// Una placa en un grupo.
//   PUT -> la muda a este grupo desde el que esté (hay que ser dueño de los dos)
import { withGroups } from '@/lib/server/http';

export const dynamic = 'force-dynamic';

export function PUT(request: Request, { params }: { params: Promise<{ id: string; board: string }> }) {
  return withGroups(request, async (person, groups) => {
    const { id, board } = await params;
    await groups.moveBoard(person, board, id);
    return { ok: true };
  });
}
