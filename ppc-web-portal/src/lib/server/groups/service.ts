// Grupos: personas y placas. Acá están las operaciones, con sus permisos, y la
// puesta al día de los vínculos en OpenRemote. Recibe la base y OpenRemote por
// parámetro, así se prueba contra una base de verdad y un OpenRemote simulado.
import type { Db, Queryable } from '../db.ts';
import { GroupError, notFound, ownersOnly } from './errors.ts';
import {
  LIMITS, can, canChangeRole, canLeave, cleanName, defaultGroupName, displayName, invitableRoles, isRole, isUuid, sameEmail,
  typedEmail,
} from './rules.ts';
import type { Role } from './rules.ts';
import * as store from './store.ts';
import type { GroupSummaryRow, InvitationRow, MemberRow } from './store.ts';
import { hashToken, isToken, newToken } from './tokens.ts';
import { diffBoard, groupLinks, isRejection, mergeDiffs, removable, samePair } from './sync.ts';
import type { Diff, LinkerPort, Pair, SyncMode } from './sync.ts';

// La cuenta que hace el pedido, tal como viene en su token de Keycloak
export interface Person {
  sub: string;
  email: string;
  name: string;
  givenName: string;
  // Keycloak comprobó que la persona lee esa casilla
  emailVerified?: boolean;
}

// El correo de una invitación. Lo manda quien implemente este puerto (SMTP);
// sin él las invitaciones se crean igual y quien invita copia el link.
export interface InvitationMail {
  to: string;
  token: string;
  group: string;
  role: Role;
  // Nombre y email de quien invita: responder el correo le escribe a esa persona
  invitedBy: string;
  replyTo: string;
  expiresAt: Date;
}

export interface MailPort {
  sendInvitation(mail: InvitationMail): Promise<void>;
}

export interface GroupDeps {
  db: Db;
  linker: LinkerPort;
  mode: SyncMode;
  mail?: MailPort;
  // Keycloak verifica los emails de las cuentas (va junto con el correo): para
  // unirse a un grupo hace falta el email verificado, y se puede invitar
  // también como dueño
  verifiedEmails?: boolean;
  log?: (line: string) => void;
}

export interface GroupView {
  id: string;
  name: string;
  role: Role;
  members: number;
  // Ids de las placas (assets de OpenRemote)
  boards: string[];
}

export interface MemberView {
  userId: string;
  name: string;
  role: Role;
  since: string;
  you: boolean;
  // Sólo para los dueños
  email?: string;
}

export interface InvitationView {
  id: string;
  email: string;
  role: Role;
  invitedBy: string;
  createdAt: string;
  expiresAt: string;
  expired: boolean;
}

// off: el portal no tiene correo configurado. failed: no se pudo mandar.
export type MailResult = 'off' | 'sent' | 'failed';

// Una invitación recién emitida. El token sale sólo acá: después no se puede
// volver a pedir, porque el portal no lo guarda.
export interface IssuedInvitation {
  invitation: InvitationView;
  token: string;
  mail: MailResult;
}

// Lo que ve quien abre el link de una invitación
export type InvitationLookup =
  // No existe, se anuló, o quien invitó ya no puede invitar
  | { state: 'gone' }
  | {
    state: 'pending';
    group: string;
    role: Role;
    invitedBy: string;
    email: string;
    expiresAt: string;
    // La cuenta con la que se entró es la invitada (null sin sesión)
    yours: boolean | null;
    // Esa cuenta ya está en el grupo
    member: boolean;
    // Es la cuenta invitada, pero antes de unirse tiene que confirmar su email
    unverified: boolean;
  }
  | { state: 'expired'; invitedBy: string; expiredAt: string }
  // `group` sólo para quien la usó
  | { state: 'accepted'; yours: boolean; group?: string };

export interface SyncResult {
  added: Pair[];
  removed: Pair[];
  // Vínculos de más que no se borraron (modo report)
  left: Pair[];
  // Cambios que OpenRemote rechazó: quedan pendientes
  failed: Pair[];
  // Placas cuyos vínculos OpenRemote no dejó leer
  unread: string[];
}

export interface Audit {
  groups: number;
  boards: number;
  missing: Pair[];
  extra: Pair[];
  // Vínculos de placas que no están en ningún grupo
  loose: Pair[];
  // Placas cuyos vínculos OpenRemote no dejó leer
  unread: string[];
}

export type ImportResult =
  | { status: 'imported'; accounts: number; groups: number; boards: number }
  | { status: 'done-before' }
  | { status: 'conflict'; shared: string[] };

const IMPORT_LOCK = 770_412_002;
// Cuánto se siguen viendo en el grupo las invitaciones vencidas
const SHOW_EXPIRED_DAYS = 30;
// Cuándo se borran las invitaciones viejas: las anuladas y las demás (después de vencer)
const PURGE_REVOKED_DAYS = 7;
const PURGE_EXPIRED_DAYS = 60;
// Cada cuánto se vuelve a comparar un grupo con OpenRemote cuando alguien entra
const STALE_MINUTES = 10;

const view = (row: GroupSummaryRow): GroupView => ({
  id: row.id, name: row.name, role: row.role, members: row.members, boards: row.boards,
});

const invitationView = (row: InvitationRow): InvitationView => ({
  id: row.id,
  email: row.email,
  role: row.role,
  invitedBy: row.created_by_name,
  createdAt: row.created_at.toISOString(),
  expiresAt: row.expires_at.toISOString(),
  expired: row.expired,
});

// Nombre de la persona como lo ven los demás del grupo
const memberName = (person: Person) => cleanName(person.name, 80) ?? displayName(person);

const boardTaken = () => new GroupError(409, 'board_taken', 'Esta placa ya está vinculada por otra persona.');
const notLinked = () => new GroupError(404, 'not_linked', 'Esa placa no está vinculada a tu cuenta.');
const lastOwner = () => new GroupError(409, 'last_owner', 'El grupo tiene que tener al menos un dueño. Antes, hacé dueña a otra persona.');
const brief = (err: unknown) => String(err instanceof Error ? err.message : err).slice(0, 160);
// OpenRemote contestó, pero no aceptó vincular a quien lo pide
const cloudRefused = () => Object.assign(new Error('OpenRemote no aceptó el vínculo'), { cloud: true });
const invitationGone = () => new GroupError(404, 'invitation_gone', 'Esta invitación no existe o ya no sirve.');
const noInvitation = () => new GroupError(404, 'no_invitation', 'Esa invitación ya no está pendiente.');
const invitationUsed = () => new GroupError(409, 'invitation_used', 'Esta invitación ya se usó.');
const invitationExpired = () => new GroupError(410, 'invitation_expired', 'Esta invitación venció. Pedile a quien te invitó que te mande otra.');
const otherAccount = () => new GroupError(403, 'other_account', 'Esta invitación es para otro email. Entrá con esa cuenta para unirte.');
const unverifiedEmail = () => new GroupError(403, 'email_unverified', 'Para unirte, primero confirmá tu email con el correo que te manda PPC.');
const badName = () => new GroupError(400, 'bad_name', `El nombre tiene que tener entre 1 y ${LIMITS.nameLength} letras, y no puede llevar links.`);

export type GroupService = ReturnType<typeof createGroupService>;

export function createGroupService(deps: GroupDeps) {
  const { db, linker } = deps;
  const log = deps.log ?? ((line: string) => console.log(`[grupos] ${line}`));
  const verifiedEmails = deps.verifiedEmails === true;
  // Si Keycloak verifica los emails, sólo vale el de una cuenta verificada
  const emailOk = (person: Person) => !verifiedEmails || person.emailVerified === true;

  // ── Un cambio de vínculos por grupo a la vez ──────────────────────────────
  // En memoria: alcanza porque el portal es un solo proceso (como rateLimit).
  // Quien toca dos grupos (una mudanza) espera el turno de los dos.
  const queues = new Map<string, Promise<void>>();
  function exclusive<T>(groupIds: string[], work: () => Promise<T>): Promise<T> {
    const keys = [...new Set(groupIds)];
    const previous = Promise.all(keys.map((key) => queues.get(key) ?? Promise.resolve()));
    const result = previous.then(work);
    const tail = result.then(() => undefined, () => undefined);
    for (const key of keys) queues.set(key, tail);
    void tail.then(() => {
      for (const key of keys) if (queues.get(key) === tail) queues.delete(key);
    });
    return result;
  }

  // Id de grupo tal como lo guarda la base, o error si no es un id
  function groupIdOrFail(raw: unknown): string {
    if (!isUuid(raw)) throw notFound();
    return raw.toLowerCase();
  }

  // Miembro del grupo, o error. Con `tx`, dentro de una transacción que ya
  // tomó el grupo.
  async function memberOrFail(q: Queryable, groupId: string, userId: string): Promise<MemberRow> {
    const member = await store.membership(q, groupId, userId);
    if (!member) throw notFound();
    return member;
  }

  async function ownerOrFail(q: Queryable, groupId: string, userId: string): Promise<MemberRow> {
    const member = await memberOrFail(q, groupId, userId);
    if (member.role !== 'owner') throw ownersOnly();
    return member;
  }

  // Toma el grupo para cambiarlo y devuelve a quien pide como miembro. Sin ser
  // parte del grupo no se llega a tomarlo: nadie de afuera puede demorar a los
  // de adentro. El rol se lee de nuevo con el grupo ya tomado.
  async function enter(tx: Queryable, groupId: string, userId: string): Promise<MemberRow> {
    await memberOrFail(tx, groupId, userId);
    if (!(await store.lockGroup(tx, groupId))) throw notFound();
    return memberOrFail(tx, groupId, userId);
  }

  async function enterAsOwner(tx: Queryable, groupId: string, userId: string): Promise<MemberRow> {
    const member = await enter(tx, groupId, userId);
    if (member.role !== 'owner') throw ownersOnly();
    return member;
  }

  // ── Vínculos en OpenRemote ────────────────────────────────────────────────

  // Lo último que se dijo de cada grupo, para no repetir la misma línea cada
  // minuto mientras algo sigue igual
  const notes = new Map<string, string>();
  function note(groupId: string, line: string | null, always = false): void {
    if (line === null) {
      notes.delete(groupId);
      return;
    }
    if (always || notes.get(groupId) !== line) log(`grupo ${groupId}: ${line}`);
    notes.set(groupId, line);
  }

  // Deja en OpenRemote lo que dice el grupo: cada persona vinculada a cada
  // placa. Se llama con el turno del grupo ya tomado (exclusive).
  //
  // Lo que sobra se borra según el modo; los vínculos que alguien cortó a
  // propósito (revoked_links) se borran siempre, y siguen anotados hasta que
  // el borrado se hizo. Primero se quita y después se agrega: que alguien
  // conserve un acceso que ya no le corresponde es peor que demorarle el
  // suyo a otro. Si OpenRemote rechaza un cambio en particular se sigue con
  // los demás; si no responde, se corta y queda pendiente.
  async function reconcileNow(groupId: string): Promise<SyncResult> {
    const result: SyncResult = { added: [], removed: [], left: [], failed: [], unread: [] };
    const state = await store.linkState(db, groupId);
    if (!state) return result;
    const revoked = await store.revokedFor(db, state.boards);

    const diffs: Diff[] = [];
    for (const assetId of state.boards) {
      try {
        diffs.push(diffBoard(assetId, state.members, await linker.assetOwners(assetId)));
      } catch (err) {
        if (!isRejection(err)) {
          // No responde: no se cambió nada. Se anota el intento, para no insistir enseguida.
          await store.markSynced(db, groupId, state.version, false).catch(() => undefined);
          throw err;
        }
        result.unread.push(assetId);
      }
    }
    const diff = mergeDiffs(diffs);
    const remove = removable(diff.extra, deps.mode, revoked);
    result.left = diff.extra.filter((pair) => !remove.includes(pair));

    let down: unknown = null;
    let reason = '';
    const attempt = async (pair: Pair, change: () => Promise<void>, done: Pair[]) => {
      if (down) {
        result.failed.push(pair);
        return;
      }
      try {
        await change();
        done.push(pair);
      } catch (err) {
        result.failed.push(pair);
        reason ||= brief(err);
        if (!isRejection(err)) down = err;
      }
    };
    for (const pair of remove) await attempt(pair, () => linker.unlinkAsset(pair.userId, pair.assetId), result.removed);
    for (const pair of diff.missing) await attempt(pair, () => linker.linkAsset(pair.userId, pair.assetId), result.added);

    // Un corte queda cumplido cuando la placa se pudo leer y el vínculo ya no
    // está (se borró recién, no existía, o la persona volvió al grupo)
    const fulfilled = revoked.filter((link) =>
      !result.unread.includes(link.assetId) && !result.failed.some((pair) => samePair(pair, link)));
    await store.clearRevoked(db, fulfilled);
    const complete = result.failed.length === 0 && result.unread.length === 0;
    await store.markSynced(db, groupId, state.version, complete);

    const parts = [
      result.added.length ? `${result.added.length} vínculos agregados` : '',
      result.removed.length ? `${result.removed.length} borrados` : '',
      result.left.length ? `${result.left.length} de más sin borrar (modo report)` : '',
      result.failed.length ? `${result.failed.length} cambios que OpenRemote no aceptó, quedan pendientes (${reason})` : '',
      result.unread.length ? `${result.unread.length} placas que OpenRemote no dejó leer` : '',
    ].filter(Boolean);
    note(groupId, parts.length ? parts.join(', ') : null, result.added.length + result.removed.length > 0);
    if (down) throw down;
    return result;
  }

  function reconcile(rawGroupId: string): Promise<SyncResult> {
    const groupId = groupIdOrFail(rawGroupId);
    return exclusive([groupId], () => reconcileNow(groupId));
  }

  // Como reconcileNow, pero si OpenRemote (o la base) no responde no falla el pedido: el
  // cambio queda anotado y se completa solo (reconcilePending). Devuelve si
  // quedó todo al día.
  async function settle(groupId: string): Promise<boolean> {
    try {
      const result = await reconcileNow(groupId);
      return result.failed.length === 0 && result.unread.length === 0;
    } catch (err) {
      note(groupId, `no se pudieron poner al día los vínculos, quedan pendientes (${brief(err)})`);
      return false;
    }
  }

  const reconcileLater = (groupId: string) => exclusive([groupId], () => settle(groupId));

  // De a una vuelta por vez: si la anterior sigue (OpenRemote lento), no se apila otra
  let pendingRun: Promise<number> | null = null;
  function reconcilePending(): Promise<number> {
    pendingRun ??= (async () => {
      let done = 0;
      for (const groupId of await store.pendingGroups(db)) if (await reconcileLater(groupId)) done += 1;
      return done;
    })().finally(() => {
      pendingRun = null;
    });
    return pendingRun;
  }

  // Grupos con una comparación ya pedida: no se pide otra hasta que termine
  const checking = new Set<string>();
  async function reconcileStale(groupIds: string[]): Promise<void> {
    const waiting = groupIds.filter((groupId) => !checking.has(groupId));
    for (const groupId of await store.staleGroups(db, waiting, STALE_MINUTES)) {
      if (checking.has(groupId)) continue;
      checking.add(groupId);
      try {
        await reconcileLater(groupId);
      } finally {
        checking.delete(groupId);
      }
    }
  }

  // Compara todo con OpenRemote sin cambiar nada
  async function audit(): Promise<Audit> {
    const result: Audit = { groups: 0, boards: 0, missing: [], extra: [], loose: [], unread: [] };
    const managed = new Set<string>();
    for (const groupId of await store.allGroupIds(db)) {
      const state = await store.linkState(db, groupId);
      if (!state) continue;
      result.groups += 1;
      for (const assetId of state.boards) {
        managed.add(assetId);
        result.boards += 1;
        try {
          const diff = diffBoard(assetId, state.members, await linker.assetOwners(assetId));
          result.missing.push(...diff.missing);
          result.extra.push(...diff.extra);
        } catch (err) {
          if (!isRejection(err)) throw err;
          result.unread.push(assetId);
        }
      }
    }
    result.loose = (await linker.allLinks()).filter((pair) => !managed.has(pair.assetId));
    return result;
  }

  // Pasa a grupos los vínculos que ya existen en OpenRemote: un grupo por
  // cuenta con placas, y esa cuenta como dueña. No toca ningún vínculo. Se
  // puede llamar las veces que sea: lo hace una sola vez.
  async function importLinks(): Promise<ImportResult> {
    if (await store.getMeta(db, 'links_imported')) return { status: 'done-before' };
    const { byUser, shared } = groupLinks(await linker.allLinks());
    if (shared.size > 0) {
      log(`no se importaron los vínculos: ${shared.size} placas están vinculadas a más de una cuenta (${[...shared.keys()].join(', ')})`);
      return { status: 'conflict', shared: [...shared.keys()] };
    }
    return db.transaction(async (tx): Promise<ImportResult> => {
      await tx.query('SELECT pg_advisory_xact_lock($1)', [IMPORT_LOCK]);
      if (await store.getMeta(tx, 'links_imported')) return { status: 'done-before' };
      let groups = 0;
      let boards = 0;
      for (const [userId, assets] of byUser) {
        const free: string[] = [];
        for (const assetId of assets) if (!(await store.boardGroup(tx, assetId))) free.push(assetId);
        if (free.length === 0) continue;
        let groupId = (await store.groupsOf(tx, userId)).find((group) => group.role === 'owner')?.id;
        if (!groupId) {
          // El nombre de la persona se sabe recién cuando entra: listGroups lo completa
          const group = await store.insertGroup(tx, { name: defaultGroupName(''), createdBy: userId, autoNamed: true });
          await store.insertMember(tx, { groupId: group.id, userId, role: 'owner' });
          groupId = group.id;
          groups += 1;
        }
        for (const assetId of free) {
          await store.insertBoard(tx, { assetId, groupId, addedBy: userId });
          boards += 1;
        }
        await store.touchLinks(tx, groupId);
      }
      const summary = { accounts: byUser.size, groups, boards };
      await store.setMeta(tx, 'links_imported', summary);
      log(`vínculos importados: ${summary.accounts} cuentas, ${groups} grupos, ${boards} placas`);
      return { status: 'imported', ...summary };
    });
  }

  // ── Grupos ────────────────────────────────────────────────────────────────

  async function listGroups(person: Person): Promise<GroupView[]> {
    await store.refreshPerson(db, person.sub, memberName(person), person.email);
    const groups = await store.groupsOf(db, person.sub);
    for (const group of groups) {
      // El grupo que se creó solo todavía no lleva el nombre de su dueña
      if (group.auto_named && group.created_by === person.sub) {
        group.name = defaultGroupName(displayName(person));
        await store.renameGroup(db, group.id, group.name);
      }
    }
    // Cada tanto, cuando la persona entra, se compara con OpenRemote
    void reconcileStale(groups.map((group) => group.id)).catch(() => undefined);
    return groups.map(view);
  }

  async function createGroup(person: Person, rawName: unknown): Promise<GroupView> {
    const name = cleanName(rawName);
    if (!name) throw badName();
    return db.transaction(async (tx) => {
      if ((await store.ownedGroupsCount(tx, person.sub)) >= LIMITS.ownedGroups) {
        throw new GroupError(409, 'too_many_groups', `Podés ser dueño de hasta ${LIMITS.ownedGroups} grupos.`);
      }
      const group = await store.insertGroup(tx, { name, createdBy: person.sub });
      await store.insertMember(tx, { groupId: group.id, userId: person.sub, role: 'owner', name: memberName(person), email: person.email });
      return { id: group.id, name: group.name, role: 'owner' as const, members: 1, boards: [] };
    });
  }

  async function renameGroup(person: Person, rawGroupId: string, rawName: unknown): Promise<{ id: string; name: string }> {
    const groupId = groupIdOrFail(rawGroupId);
    const name = cleanName(rawName);
    if (!name) throw badName();
    return db.transaction(async (tx) => {
      await enterAsOwner(tx, groupId, person.sub);
      await store.renameGroup(tx, groupId, name);
      return { id: groupId, name };
    });
  }

  async function deleteGroup(person: Person, rawGroupId: string): Promise<void> {
    const groupId = groupIdOrFail(rawGroupId);
    await db.transaction(async (tx) => {
      await enterAsOwner(tx, groupId, person.sub);
      if ((await store.boardsOf(tx, groupId)).length > 0) {
        throw new GroupError(409, 'has_boards', 'Para eliminar el grupo, primero desvinculá sus placas o movelas a otro.');
      }
      await store.deleteGroup(tx, groupId);
    });
  }

  // ── Personas ──────────────────────────────────────────────────────────────

  async function listMembers(person: Person, rawGroupId: string): Promise<MemberView[]> {
    const groupId = groupIdOrFail(rawGroupId);
    const me = await memberOrFail(db, groupId, person.sub);
    const withEmail = can(me.role, 'seeEmails');
    return (await store.membersOf(db, groupId)).map((member) => ({
      userId: member.user_id,
      name: member.name,
      role: member.role,
      since: member.since.toISOString(),
      you: member.user_id === person.sub,
      ...(withEmail ? { email: member.email } : {}),
    }));
  }

  async function setMemberRole(person: Person, rawGroupId: string, userId: string, role: unknown): Promise<void> {
    const groupId = groupIdOrFail(rawGroupId);
    if (!isRole(role)) throw new GroupError(400, 'bad_role', 'El rol tiene que ser dueño o miembro.');
    await db.transaction(async (tx) => {
      await enterAsOwner(tx, groupId, person.sub);
      const target = await store.membership(tx, groupId, userId);
      if (!target) throw new GroupError(404, 'no_member', 'Esa persona no está en el grupo.');
      if (!canChangeRole(target.role, role, await store.ownersCount(tx, groupId))) throw lastOwner();
      await store.setRole(tx, groupId, userId, role);
      // Quien deja de ser dueño deja de invitar: sus invitaciones en pie caen con el rol
      if (role !== 'owner') await store.revokeInvitationsBy(tx, groupId, userId);
    });
  }

  // Quitar a alguien (un dueño) o salir (cualquiera, a sí mismo)
  async function removeMember(person: Person, rawGroupId: string, userId: string): Promise<void> {
    const groupId = groupIdOrFail(rawGroupId);
    await db.transaction(async (tx) => {
      const me = await enter(tx, groupId, person.sub);
      const leaving = userId === person.sub;
      if (!leaving && !can(me.role, 'manageMembers')) throw ownersOnly();
      const target = leaving ? me : await store.membership(tx, groupId, userId);
      if (!target) throw new GroupError(404, 'no_member', 'Esa persona no está en el grupo.');
      if (!canLeave(target.role, await store.ownersCount(tx, groupId))) throw lastOwner();
      await store.deleteMember(tx, groupId, userId);
      await store.revokeInvitationsBy(tx, groupId, userId);
      // El corte queda anotado junto con la baja: si OpenRemote no responde
      // ahora, se hace igual cuando vuelva
      await store.revokeLinks(tx, (await store.boardsOf(tx, groupId)).map((assetId) => ({ userId, assetId })));
      await store.touchLinks(tx, groupId);
    });
    // Deja de ver las placas de verdad: OpenRemote le niega el acceso
    await reconcileLater(groupId);
  }

  // ── Invitaciones ──────────────────────────────────────────────────────────

  async function listInvitations(person: Person, rawGroupId: string): Promise<{ invitations: InvitationView[]; mail: boolean; roles: readonly Role[] }> {
    const groupId = groupIdOrFail(rawGroupId);
    await ownerOrFail(db, groupId, person.sub);
    const rows = await store.pendingInvitations(db, groupId, SHOW_EXPIRED_DAYS);
    return { invitations: rows.map(invitationView), mail: Boolean(deps.mail), roles: invitableRoles(verifiedEmails) };
  }

  // Emite un link para ese email, dentro de una transacción que ya tomó el
  // grupo (y el turno de quien invita). La que hubiera en pie para el mismo
  // email queda anulada: sirve sólo el link más nuevo.
  async function issue(tx: Queryable, person: Person, groupId: string, email: string, role: Role): Promise<{ row: InvitationRow; token: string }> {
    if ((await store.boardsOf(tx, groupId)).length === 0) {
      throw new GroupError(409, 'no_boards', 'Para invitar, el grupo tiene que tener al menos una placa.');
    }
    if (sameEmail(person.email, email) || (await store.memberHasEmail(tx, groupId, email))) {
      throw new GroupError(409, 'already_member', 'Esa persona ya está en el grupo.');
    }
    if ((await store.membersCount(tx, groupId)) >= LIMITS.members) {
      throw new GroupError(409, 'group_full', `Un grupo puede tener hasta ${LIMITS.members} personas.`);
    }
    if ((await store.invitationsLastHour(tx, person.sub)) >= LIMITS.invitationsPerHour) {
      throw new GroupError(429, 'too_many_invitations', `Se pueden mandar hasta ${LIMITS.invitationsPerHour} invitaciones por hora. Probá de nuevo más tarde.`);
    }
    if ((await store.groupInvitationsLastHour(tx, groupId)) >= LIMITS.groupInvitationsPerHour) {
      throw new GroupError(429, 'too_many_invitations', `De un grupo salen hasta ${LIMITS.groupInvitationsPerHour} invitaciones por hora. Probá de nuevo más tarde.`);
    }
    await store.revokeInvitationsTo(tx, groupId, email);
    if ((await store.liveInvitationsCount(tx, groupId)) >= LIMITS.pendingInvitations) {
      throw new GroupError(409, 'too_many_pending', `Un grupo puede tener hasta ${LIMITS.pendingInvitations} invitaciones pendientes. Anulá alguna para mandar otra.`);
    }
    const token = newToken();
    const row = await store.insertInvitation(tx, {
      groupId, email, role, tokenHash: hashToken(token), createdBy: person.sub, createdByName: memberName(person),
      days: LIMITS.invitationDays,
    });
    await store.logInvitation(tx, person.sub, groupId);
    return { row, token };
  }

  // Manda el correo, si el portal tiene con qué. Que falle no deshace la
  // invitación: quien invita tiene el link para mandarlo por otro lado.
  async function deliver(person: Person, group: string, row: InvitationRow, token: string): Promise<IssuedInvitation> {
    let mail: MailResult = 'off';
    if (deps.mail) {
      try {
        await deps.mail.sendInvitation({
          to: row.email, token, group, role: row.role, invitedBy: row.created_by_name, replyTo: person.email, expiresAt: row.expires_at,
        });
        mail = 'sent';
      } catch (err) {
        mail = 'failed';
        log(`no se pudo mandar el correo de la invitación ${row.id}: ${brief(err)}`);
      }
    }
    return { invitation: invitationView(row), token, mail };
  }

  async function invite(person: Person, rawGroupId: string, rawEmail: unknown, rawRole: unknown): Promise<IssuedInvitation> {
    const groupId = groupIdOrFail(rawGroupId);
    const email = typedEmail(rawEmail);
    if (!email) throw new GroupError(400, 'bad_email', 'Revisá el email: no parece una dirección válida.');
    if (!isRole(rawRole)) throw new GroupError(400, 'bad_role', 'El rol tiene que ser dueño o miembro.');
    if (!invitableRoles(verifiedEmails).includes(rawRole)) {
      throw new GroupError(400, 'owner_by_invitation', 'Se invita como miembro. Cuando la persona ya esté en el grupo, la podés pasar a dueño.');
    }
    const issued = await db.transaction(async (tx) => {
      await ownerOrFail(tx, groupId, person.sub);
      await store.lockInviter(tx, person.sub);
      await enterAsOwner(tx, groupId, person.sub);
      const group = await store.getGroup(tx, groupId);
      return { ...(await issue(tx, person, groupId, email, rawRole)), group: group?.name ?? '' };
    });
    return deliver(person, issued.group, issued.row, issued.token);
  }

  // Otro link para la misma persona (el anterior deja de servir), también si
  // la invitación ya venció
  async function resendInvitation(person: Person, rawGroupId: string, invitationId: string): Promise<IssuedInvitation> {
    const groupId = groupIdOrFail(rawGroupId);
    if (!isUuid(invitationId)) throw noInvitation();
    const issued = await db.transaction(async (tx) => {
      await ownerOrFail(tx, groupId, person.sub);
      await store.lockInviter(tx, person.sub);
      await enterAsOwner(tx, groupId, person.sub);
      const previous = await store.invitationOf(tx, groupId, invitationId.toLowerCase(), true);
      if (!previous || previous.status !== 'pending') throw noInvitation();
      const group = await store.getGroup(tx, groupId);
      return { ...(await issue(tx, person, groupId, previous.email, previous.role)), group: group?.name ?? '' };
    });
    return deliver(person, issued.group, issued.row, issued.token);
  }

  async function revokeInvitation(person: Person, rawGroupId: string, invitationId: string): Promise<void> {
    const groupId = groupIdOrFail(rawGroupId);
    if (!isUuid(invitationId)) throw noInvitation();
    await db.transaction(async (tx) => {
      await enterAsOwner(tx, groupId, person.sub);
      const invitation = await store.invitationOf(tx, groupId, invitationId.toLowerCase(), true);
      if (!invitation || !(await store.revokeInvitation(tx, invitation.id))) throw noInvitation();
    });
  }

  // Quien invitó tiene que seguir siendo dueño: si no, la invitación no vale
  async function inviterStillOwner(q: Queryable, invitation: InvitationRow): Promise<boolean> {
    return (await store.membership(q, invitation.group_id, invitation.created_by))?.role === 'owner';
  }

  // Lo que se muestra al abrir el link. No cambia nada: abrir no es aceptar.
  // `person` es la cuenta con la que se entró, si hay sesión.
  async function lookupInvitation(token: unknown, person: Person | null): Promise<InvitationLookup> {
    if (!isToken(token)) return { state: 'gone' };
    const invitation = await store.invitationByHash(db, hashToken(token));
    if (!invitation || invitation.status === 'revoked') return { state: 'gone' };
    const group = await store.getGroup(db, invitation.group_id);
    if (!group) return { state: 'gone' };
    if (invitation.status === 'accepted') {
      // «Ya sos parte» sólo si la usó esta cuenta y sigue en el grupo
      const yours = person !== null && invitation.accepted_by === person.sub
        && (await store.membership(db, invitation.group_id, person.sub)) !== null;
      return { state: 'accepted', yours, ...(yours ? { group: group.name } : {}) };
    }
    if (!(await inviterStillOwner(db, invitation))) return { state: 'gone' };
    if (invitation.expired) {
      return { state: 'expired', invitedBy: invitation.created_by_name, expiredAt: invitation.expires_at.toISOString() };
    }
    return {
      state: 'pending',
      group: group.name,
      role: invitation.role,
      invitedBy: invitation.created_by_name,
      email: invitation.email,
      expiresAt: invitation.expires_at.toISOString(),
      yours: person ? sameEmail(person.email, invitation.email) : null,
      member: person ? (await store.membership(db, invitation.group_id, person.sub)) !== null : false,
      unverified: person !== null && sameEmail(person.email, invitation.email) && !emailOk(person),
    };
  }

  // Unirse al grupo con el link. Sirve una vez, y sólo a la cuenta que tiene
  // el email invitado. Dos intentos a la vez dejan a una sola persona unida:
  // el segundo espera a que termine el primero y encuentra la invitación usada.
  async function acceptInvitation(person: Person, token: unknown): Promise<{ groupId: string; group: string; role: Role; already: boolean }> {
    if (!isToken(token)) throw invitationGone();
    const tokenHash = hashToken(token);
    const found = await store.invitationByHash(db, tokenHash);
    if (!found) throw invitationGone();
    const groupId = found.group_id;
    // Lo que ya se sabe sin tomar el grupo: quien tiene un link que no es
    // para su cuenta (o uno anulado, usado o vencido) no hace esperar a nadie.
    // Adentro se vuelve a mirar todo, con el grupo y la invitación tomados.
    if (found.status === 'revoked') throw invitationGone();
    if (found.status === 'accepted' && found.accepted_by !== person.sub) throw invitationUsed();
    if (found.status === 'pending') {
      if (!(await inviterStillOwner(db, found))) throw invitationGone();
      if (found.expired) throw invitationExpired();
      if (!sameEmail(person.email, found.email)) throw otherAccount();
      if (!emailOk(person)) throw unverifiedEmail();
    }

    const joined = await db.transaction(async (tx) => {
      const group = await store.lockGroup(tx, groupId);
      const invitation = await store.invitationByHash(tx, tokenHash, true);
      if (!group || !invitation || invitation.status === 'revoked') throw invitationGone();
      const mine = await store.membership(tx, groupId, person.sub);
      if (invitation.status === 'accepted') {
        if (invitation.accepted_by === person.sub && mine) return { group: group.name, role: mine.role, already: true };
        throw invitationUsed();
      }
      if (!(await inviterStillOwner(tx, invitation))) throw invitationGone();
      if (invitation.expired) throw invitationExpired();
      if (!sameEmail(person.email, invitation.email)) throw otherAccount();
      if (!emailOk(person)) throw unverifiedEmail();
      if (mine) {
        // Ya estaba (se sumó por otro lado): la invitación queda usada y nada más
        await store.markAccepted(tx, invitation.id, person.sub);
        return { group: group.name, role: mine.role, already: true };
      }
      if ((await store.membersCount(tx, groupId)) >= LIMITS.members) {
        throw new GroupError(409, 'group_full', `El grupo ya tiene ${LIMITS.members} personas, que es el máximo.`);
      }
      await store.insertMember(tx, {
        groupId, userId: person.sub, role: invitation.role, invitedBy: invitation.created_by,
        name: memberName(person), email: person.email,
      });
      await store.markAccepted(tx, invitation.id, person.sub);
      await store.touchLinks(tx, groupId);
      return { group: group.name, role: invitation.role, already: false };
    });
    // Los vínculos en OpenRemote: si no responde ahora, la persona ya está en
    // el grupo y ve las placas cuando vuelva
    if (!joined.already) await reconcileLater(groupId);
    return { groupId, ...joined };
  }

  const purgeInvitations = () => store.purgeInvitations(db, PURGE_REVOKED_DAYS, PURGE_EXPIRED_DAYS);

  // ── Placas ────────────────────────────────────────────────────────────────

  // Suma la placa a un grupo del que la persona es dueña: el que indique, el
  // único que tenga, o uno nuevo si no tiene ninguno.
  async function linkBoard(person: Person, assetId: string, rawGroupId?: string): Promise<{ groupId: string; created: boolean; already: boolean }> {
    const groupId = rawGroupId === undefined ? undefined : groupIdOrFail(rawGroupId);
    const mine: Pair = { userId: person.sub, assetId };
    const reached = (result: SyncResult) =>
      !result.unread.includes(assetId) && !result.failed.some((pair) => samePair(pair, mine));

    const current = await store.boardGroup(db, assetId);
    if (current) {
      if (!(await store.membership(db, current, person.sub))) throw boardTaken();
      if (groupId && groupId !== current) {
        throw new GroupError(409, 'board_in_other_group', 'Esa placa ya está en otro de tus grupos. Para cambiarla, movela desde el grupo.');
      }
      if (!reached(await reconcile(current))) throw cloudRefused();
      return { groupId: current, created: false, already: true };
    }
    // Un vínculo suelto de otra cuenta (hecho fuera de los grupos) también la ocupa
    if ((await linker.assetOwners(assetId)).some((owner) => owner !== person.sub)) throw boardTaken();

    const target = await db.transaction(async (tx) => {
      let id = groupId;
      let created = false;
      if (!id) {
        const owned = (await store.groupsOf(tx, person.sub)).filter((group) => group.role === 'owner');
        if (owned.length > 1) {
          throw new GroupError(400, 'choose_group', 'Elegí a qué grupo sumar la placa.', {
            groups: owned.map((group) => ({ id: group.id, name: group.name })),
          });
        }
        id = owned[0]?.id;
      }
      if (id) {
        await enterAsOwner(tx, id, person.sub);
      } else {
        const group = await store.insertGroup(tx, { name: defaultGroupName(displayName(person)), createdBy: person.sub });
        await store.insertMember(tx, { groupId: group.id, userId: person.sub, role: 'owner', name: memberName(person), email: person.email });
        id = group.id;
        created = true;
      }
      if ((await store.boardsOf(tx, id)).length >= LIMITS.boards) {
        throw new GroupError(409, 'too_many_boards', `Un grupo puede tener hasta ${LIMITS.boards} placas.`);
      }
      // Si otra persona la vinculó en este instante, gana quien llegó primero
      if (!(await store.insertBoard(tx, { assetId, groupId: id, addedBy: person.sub }))) throw boardTaken();
      // Lo anotado de un grupo anterior de esta placa ya no corre
      await store.clearRevokedAsset(tx, assetId);
      await store.touchLinks(tx, id);
      return { id, created };
    });

    await exclusive([target.id], async () => {
      let failure: unknown = null;
      try {
        if (reached(await reconcileNow(target.id))) return;
        failure = cloudRefused();
      } catch (err) {
        failure = err;
      }
      // No se pudo vincular a quien la pidió: se deshace, así puede reintentar.
      // La placa vuelve a quedar libre, sin vínculos a medias de nadie.
      try {
        for (const userId of await linker.assetOwners(assetId)) await linker.unlinkAsset(userId, assetId);
      } catch { /* OpenRemote no responde: tampoco llegó a vincular a nadie */ }
      await db.transaction(async (tx) => {
        await store.lockGroup(tx, target.id);
        await store.deleteBoard(tx, assetId, target.id);
      }).catch(() => undefined);
      throw failure;
    });
    return { groupId: target.id, created: target.created, already: false };
  }

  // Saca la placa de su grupo: deja de verla todo el grupo y queda libre para
  // vincularse de nuevo con su código
  async function unlinkBoard(person: Person, assetId: string): Promise<void> {
    const groupId = await store.boardGroup(db, assetId);
    if (!groupId) {
      // Vínculo suelto, de antes de los grupos: cada cuenta suelta el suyo
      if (!(await linker.assetOwners(assetId)).includes(person.sub)) throw notLinked();
      await linker.unlinkAsset(person.sub, assetId);
      return;
    }
    const allowed = async () => {
      const me = await store.membership(db, groupId, person.sub);
      if (!me) throw notLinked();
      if (!can(me.role, 'manageBoards')) throw ownersOnly();
    };
    await allowed();
    await exclusive([groupId], async () => {
      // De nuevo, ya con el turno del grupo: mientras esperaba, otro dueño
      // pudo mudar la placa o cambiarle el rol a quien pide
      if ((await store.boardGroup(db, assetId)) !== groupId) throw notLinked();
      await allowed();
      try {
        for (const userId of await linker.assetOwners(assetId)) await linker.unlinkAsset(userId, assetId);
      } catch (err) {
        // Quedó a medias: la placa sigue en el grupo y los vínculos que se
        // llegaron a borrar se reponen solos. Se puede reintentar.
        await store.touchLinks(db, groupId).catch(() => undefined);
        throw err;
      }
      await db.transaction(async (tx) => {
        await store.lockGroup(tx, groupId);
        await store.deleteBoard(tx, assetId, groupId);
        await store.clearRevokedAsset(tx, assetId);
      });
    });
  }

  // Pasa la placa a otro grupo. Hay que ser dueño de los dos.
  async function moveBoard(person: Person, assetId: string, rawToGroupId: string): Promise<void> {
    const toGroupId = groupIdOrFail(rawToGroupId);
    const fromGroupId = await store.boardGroup(db, assetId);
    if (!fromGroupId) throw notLinked();
    if (fromGroupId === toGroupId) {
      await ownerOrFail(db, toGroupId, person.sub);
      return;
    }
    // Con el turno de los dos grupos: ninguna puesta al día de uno u otro se
    // cruza con la mudanza
    await exclusive([fromGroupId, toGroupId], async () => {
      await db.transaction(async (tx) => {
        await memberOrFail(tx, fromGroupId, person.sub);
        await memberOrFail(tx, toGroupId, person.sub);
        // Siempre en el mismo orden, para que dos mudanzas cruzadas no se traben
        for (const id of [fromGroupId, toGroupId].sort()) if (!(await store.lockGroup(tx, id))) throw notFound();
        await ownerOrFail(tx, fromGroupId, person.sub);
        await ownerOrFail(tx, toGroupId, person.sub);
        if ((await store.boardGroup(tx, assetId)) !== fromGroupId) throw notLinked();
        if ((await store.boardsOf(tx, toGroupId)).length >= LIMITS.boards) {
          throw new GroupError(409, 'too_many_boards', `Un grupo puede tener hasta ${LIMITS.boards} placas.`);
        }
        await store.moveBoard(tx, assetId, toGroupId);
        // Quien estaba en el grupo de antes y no está en el nuevo deja de verla
        const stay = new Set((await store.membersOf(tx, toGroupId)).map((member) => member.user_id));
        const leaving = (await store.membersOf(tx, fromGroupId)).map((member) => member.user_id).filter((userId) => !stay.has(userId));
        await store.revokeLinks(tx, leaving.map((userId) => ({ userId, assetId })));
        await store.touchLinks(tx, fromGroupId);
        await store.touchLinks(tx, toGroupId);
      });
      await settle(toGroupId);
      await settle(fromGroupId);
    });
  }

  return {
    listGroups, createGroup, renameGroup, deleteGroup,
    listMembers, setMemberRole, removeMember,
    listInvitations, invite, resendInvitation, revokeInvitation, lookupInvitation, acceptInvitation, purgeInvitations,
    linkBoard, unlinkBoard, moveBoard,
    reconcile, reconcilePending, audit, importLinks,
  };
}
