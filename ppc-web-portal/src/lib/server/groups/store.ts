// Consultas a la base del portal. Cada función recibe por dónde consultar: la
// base suelta o una transacción abierta.
import type { Queryable } from '../db.ts';
import type { Role } from './rules.ts';
import type { Pair } from './sync.ts';

export interface GroupRow {
  id: string;
  name: string;
  auto_named: boolean;
  created_by: string;
  created_at: Date;
}

export interface MemberRow {
  group_id: string;
  user_id: string;
  role: Role;
  since: Date;
  invited_by: string | null;
  name: string;
  email: string;
}

export interface GroupSummaryRow extends GroupRow {
  role: Role;
  members: number;
  boards: string[];
}

const GROUP = 'id, name, auto_named, created_by, created_at';

// Toma el grupo para cambiarlo: quien venga después espera a que termine esta
// transacción. Todo cambio de personas o placas empieza por acá.
export async function lockGroup(q: Queryable, groupId: string): Promise<GroupRow | null> {
  return (await q.query<GroupRow>(`SELECT ${GROUP} FROM groups WHERE id = $1 FOR UPDATE`, [groupId])).rows[0] ?? null;
}

export async function getGroup(q: Queryable, groupId: string): Promise<GroupRow | null> {
  return (await q.query<GroupRow>(`SELECT ${GROUP} FROM groups WHERE id = $1`, [groupId])).rows[0] ?? null;
}

export async function insertGroup(q: Queryable, group: { name: string; createdBy: string; autoNamed?: boolean }): Promise<GroupRow> {
  return (await q.query<GroupRow>(
    `INSERT INTO groups (name, created_by, auto_named) VALUES ($1, $2, $3) RETURNING ${GROUP}`,
    [group.name, group.createdBy, group.autoNamed ?? false],
  )).rows[0];
}

export async function renameGroup(q: Queryable, groupId: string, name: string): Promise<void> {
  await q.query('UPDATE groups SET name = $2, auto_named = false WHERE id = $1', [groupId, name]);
}

export async function deleteGroup(q: Queryable, groupId: string): Promise<void> {
  await q.query('DELETE FROM groups WHERE id = $1', [groupId]);
}

// Grupos de una persona, del más viejo al más nuevo
export async function groupsOf(q: Queryable, userId: string): Promise<GroupSummaryRow[]> {
  return (await q.query<GroupSummaryRow>(
    `SELECT g.id, g.name, g.auto_named, g.created_by, g.created_at, m.role,
            (SELECT count(*)::int FROM group_members x WHERE x.group_id = g.id) AS members,
            COALESCE((SELECT array_agg(b.asset_id ORDER BY b.added_at, b.asset_id)
                        FROM group_boards b WHERE b.group_id = g.id), '{}') AS boards
       FROM group_members m JOIN groups g ON g.id = m.group_id
      WHERE m.user_id = $1
      ORDER BY g.created_at, g.id`,
    [userId],
  )).rows;
}

export async function ownedGroupsCount(q: Queryable, userId: string): Promise<number> {
  return (await q.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM group_members WHERE user_id = $1 AND role = 'owner'", [userId],
  )).rows[0].n;
}

const MEMBER = 'group_id, user_id, role, since, invited_by, name, email';

export async function membership(q: Queryable, groupId: string, userId: string): Promise<MemberRow | null> {
  return (await q.query<MemberRow>(
    `SELECT ${MEMBER} FROM group_members WHERE group_id = $1 AND user_id = $2`, [groupId, userId],
  )).rows[0] ?? null;
}

// Personas del grupo: primero los dueños, después por antigüedad
export async function membersOf(q: Queryable, groupId: string): Promise<MemberRow[]> {
  return (await q.query<MemberRow>(
    `SELECT ${MEMBER} FROM group_members WHERE group_id = $1
      ORDER BY (role = 'owner') DESC, since, user_id`,
    [groupId],
  )).rows;
}

export async function ownersCount(q: Queryable, groupId: string): Promise<number> {
  return (await q.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM group_members WHERE group_id = $1 AND role = 'owner'", [groupId],
  )).rows[0].n;
}

export async function insertMember(q: Queryable, member: {
  groupId: string; userId: string; role: Role; invitedBy?: string | null; name?: string; email?: string;
}): Promise<void> {
  await q.query(
    `INSERT INTO group_members (group_id, user_id, role, invited_by, name, email) VALUES ($1, $2, $3, $4, $5, $6)`,
    [member.groupId, member.userId, member.role, member.invitedBy ?? null, member.name ?? '', member.email ?? ''],
  );
}

export async function setRole(q: Queryable, groupId: string, userId: string, role: Role): Promise<void> {
  await q.query('UPDATE group_members SET role = $3 WHERE group_id = $1 AND user_id = $2', [groupId, userId, role]);
}

export async function deleteMember(q: Queryable, groupId: string, userId: string): Promise<void> {
  await q.query('DELETE FROM group_members WHERE group_id = $1 AND user_id = $2', [groupId, userId]);
}

// Pone al día la copia del nombre y el email de una cuenta, en todos sus grupos
export async function refreshPerson(q: Queryable, userId: string, name: string, email: string): Promise<void> {
  await q.query(
    `UPDATE group_members SET name = $2, email = $3
      WHERE user_id = $1 AND (name IS DISTINCT FROM $2 OR email IS DISTINCT FROM $3)`,
    [userId, name, email],
  );
}

// ── Placas ──────────────────────────────────────────────────────────────────

export async function boardGroup(q: Queryable, assetId: string): Promise<string | null> {
  return (await q.query<{ group_id: string }>('SELECT group_id FROM group_boards WHERE asset_id = $1', [assetId])).rows[0]?.group_id ?? null;
}

export async function boardsOf(q: Queryable, groupId: string): Promise<string[]> {
  return (await q.query<{ asset_id: string }>(
    'SELECT asset_id FROM group_boards WHERE group_id = $1 ORDER BY added_at, asset_id', [groupId],
  )).rows.map((row) => row.asset_id);
}

// false si la placa ya estaba en algún grupo
export async function insertBoard(q: Queryable, board: { assetId: string; groupId: string; addedBy: string }): Promise<boolean> {
  return (await q.query(
    `INSERT INTO group_boards (asset_id, group_id, added_by) VALUES ($1, $2, $3) ON CONFLICT (asset_id) DO NOTHING`,
    [board.assetId, board.groupId, board.addedBy],
  )).rowCount === 1;
}

export async function moveBoard(q: Queryable, assetId: string, groupId: string): Promise<void> {
  await q.query('UPDATE group_boards SET group_id = $2 WHERE asset_id = $1', [assetId, groupId]);
}

// Saca la placa de ese grupo (y sólo si sigue en ese grupo)
export async function deleteBoard(q: Queryable, assetId: string, groupId: string): Promise<boolean> {
  return (await q.query('DELETE FROM group_boards WHERE asset_id = $1 AND group_id = $2', [assetId, groupId])).rowCount === 1;
}

// ── Vínculos en OpenRemote ──────────────────────────────────────────────────

// Hay un cambio que todavía no llegó a OpenRemote
export async function touchLinks(q: Queryable, groupId: string): Promise<void> {
  await q.query('UPDATE groups SET links_version = links_version + 1 WHERE id = $1', [groupId]);
}

export interface LinkState {
  version: string;
  members: string[];
  boards: string[];
}

// Lo que debería haber en OpenRemote para ese grupo, y a qué versión corresponde
export async function linkState(q: Queryable, groupId: string): Promise<LinkState | null> {
  const row = (await q.query<{ version: string; members: string[]; boards: string[] }>(
    `SELECT g.links_version::text AS version,
            COALESCE((SELECT array_agg(m.user_id ORDER BY m.user_id) FROM group_members m WHERE m.group_id = g.id), '{}') AS members,
            COALESCE((SELECT array_agg(b.asset_id ORDER BY b.asset_id) FROM group_boards b WHERE b.group_id = g.id), '{}') AS boards
       FROM groups g WHERE g.id = $1`,
    [groupId],
  )).rows[0];
  return row ?? null;
}

export async function markSynced(q: Queryable, groupId: string, version: string, complete: boolean): Promise<void> {
  await q.query(
    `UPDATE groups SET links_checked_at = now(),
            links_synced = CASE WHEN $3 THEN GREATEST(links_synced, $2::bigint) ELSE links_synced END
      WHERE id = $1`,
    [groupId, version, complete],
  );
}

// Grupos con cambios que no llegaron a OpenRemote
export async function pendingGroups(q: Queryable): Promise<string[]> {
  return (await q.query<{ id: string }>('SELECT id FROM groups WHERE links_version > links_synced ORDER BY created_at')).rows.map((r) => r.id);
}

// De esos grupos, los que hace más de `minutes` que no se comparan con OpenRemote
export async function staleGroups(q: Queryable, groupIds: string[], minutes: number): Promise<string[]> {
  if (groupIds.length === 0) return [];
  return (await q.query<{ id: string }>(
    `SELECT id FROM groups WHERE id = ANY($1::uuid[])
        AND (links_checked_at IS NULL OR links_checked_at < now() - make_interval(mins => $2))`,
    [groupIds, minutes],
  )).rows.map((r) => r.id);
}

export async function allGroupIds(q: Queryable): Promise<string[]> {
  return (await q.query<{ id: string }>('SELECT id FROM groups ORDER BY created_at, id')).rows.map((r) => r.id);
}

// ── Accesos a cortar ────────────────────────────────────────────────────────

// Un vínculo anotado para borrar, con el momento en que se anotó
export interface RevokedLink extends Pair {
  at: string;
}

// Anota que esas cuentas ya no tienen que estar vinculadas a esas placas
export async function revokeLinks(q: Queryable, pairs: readonly Pair[]): Promise<void> {
  if (pairs.length === 0) return;
  await q.query(
    `INSERT INTO revoked_links (asset_id, user_id)
     SELECT * FROM unnest($1::text[], $2::text[])
     ON CONFLICT (asset_id, user_id) DO UPDATE SET at = now()`,
    [pairs.map((pair) => pair.assetId), pairs.map((pair) => pair.userId)],
  );
}

export async function revokedFor(q: Queryable, assetIds: readonly string[]): Promise<RevokedLink[]> {
  if (assetIds.length === 0) return [];
  return (await q.query<{ asset_id: string; user_id: string; at: string }>(
    `SELECT asset_id, user_id, at::text AS at FROM revoked_links
      WHERE asset_id = ANY($1::text[]) ORDER BY asset_id, user_id`,
    [assetIds],
  )).rows.map((row) => ({ assetId: row.asset_id, userId: row.user_id, at: row.at }));
}

// Borra las anotaciones ya cumplidas. Una que se volvió a anotar después de
// leída (otra baja de la misma cuenta) tiene otro momento y se queda.
export async function clearRevoked(q: Queryable, done: readonly RevokedLink[]): Promise<void> {
  if (done.length === 0) return;
  await q.query(
    `DELETE FROM revoked_links r
      USING unnest($1::text[], $2::text[], $3::text[]) AS done(asset_id, user_id, at)
      WHERE r.asset_id = done.asset_id AND r.user_id = done.user_id AND r.at = done.at::timestamptz`,
    [done.map((link) => link.assetId), done.map((link) => link.userId), done.map((link) => link.at)],
  );
}

// La placa quedó sin ningún vínculo: no queda nada por borrar
export async function clearRevokedAsset(q: Queryable, assetId: string): Promise<void> {
  await q.query('DELETE FROM revoked_links WHERE asset_id = $1', [assetId]);
}

// ── Notas del propio portal ─────────────────────────────────────────────────

export async function getMeta<T>(q: Queryable, key: string): Promise<T | null> {
  return (await q.query<{ value: T }>('SELECT value FROM meta WHERE key = $1', [key])).rows[0]?.value ?? null;
}

export async function setMeta(q: Queryable, key: string, value: unknown): Promise<void> {
  await q.query(
    `INSERT INTO meta (key, value) VALUES ($1, $2::jsonb)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, at = now()`,
    [key, JSON.stringify(value)],
  );
}
