// Vínculos placa-cuenta en OpenRemote, derivados de los grupos: cada persona
// queda vinculada a todas las placas de sus grupos. Acá está la comparación
// entre lo que debería haber y lo que hay. Sin dependencias: `npm test`.

// Lo que el portal le pide a OpenRemote (con el usuario de servicio ppc-linker)
export interface LinkerPort {
  // Cuentas vinculadas a una placa
  assetOwners(assetId: string): Promise<string[]>;
  // Todos los vínculos del realm
  allLinks(): Promise<Pair[]>;
  linkAsset(userId: string, assetId: string): Promise<void>;
  unlinkAsset(userId: string, assetId: string): Promise<void>;
}

export interface Pair {
  userId: string;
  assetId: string;
}

export interface Diff {
  // Vínculos que faltan en OpenRemote
  missing: Pair[];
  // Vínculos que sobran: alguien que no está en el grupo de esa placa
  extra: Pair[];
}

// report: agrega lo que falta y sólo informa lo que sobra, sin borrarlo.
// apply: además borra lo que sobra.
export type SyncMode = 'report' | 'apply';

export function parseSyncMode(value: string | undefined): SyncMode {
  return value === 'apply' ? 'apply' : 'report';
}

export function diffBoard(assetId: string, desired: readonly string[], actual: readonly string[]): Diff {
  const want = new Set(desired);
  const have = new Set(actual);
  return {
    missing: [...want].filter((userId) => !have.has(userId)).map((userId) => ({ userId, assetId })),
    extra: [...have].filter((userId) => !want.has(userId)).map((userId) => ({ userId, assetId })),
  };
}

export function mergeDiffs(diffs: readonly Diff[]): Diff {
  return { missing: diffs.flatMap((d) => d.missing), extra: diffs.flatMap((d) => d.extra) };
}

// OpenRemote contestó que ese pedido en particular no va (la cuenta o la placa
// ya no existen allá). No es lo mismo que no contestar o estar caído: lo demás
// se puede seguir haciendo.
export function isRejection(err: unknown): boolean {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === 'number' && [400, 403, 404, 409].includes(status);
}

export const samePair = (a: Pair, b: Pair) => a.userId === b.userId && a.assetId === b.assetId;

// Qué se borra de lo que sobra: todo en modo apply; en modo report, sólo los
// vínculos que alguien cortó a propósito (`revoked`: quitó a esa persona del
// grupo, o mudó la placa a un grupo donde no está).
export function removable(extra: readonly Pair[], mode: SyncMode, revoked: readonly Pair[] = []): Pair[] {
  if (mode === 'apply') return [...extra];
  return extra.filter((pair) => revoked.some((other) => samePair(pair, other)));
}

// Una placa por cuenta y, por las dudas, ninguna repetida: lo que hay que
// saber de los vínculos que ya existen antes de pasarlos a grupos.
export function groupLinks(links: readonly Pair[]): { byUser: Map<string, string[]>; shared: Map<string, string[]> } {
  const byUser = new Map<string, string[]>();
  const byAsset = new Map<string, string[]>();
  for (const { userId, assetId } of links) {
    const assets = byUser.get(userId) ?? [];
    if (!assets.includes(assetId)) assets.push(assetId);
    byUser.set(userId, assets);
    const users = byAsset.get(assetId) ?? [];
    if (!users.includes(userId)) users.push(userId);
    byAsset.set(assetId, users);
  }
  const shared = new Map([...byAsset].filter(([, users]) => users.length > 1));
  return { byUser, shared };
}
