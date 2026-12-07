// Grupos: personas y placas. Acá están las operaciones, con sus permisos, y la
// puesta al día de los vínculos en OpenRemote. Recibe la base y OpenRemote por
// parámetro, así se prueba contra una base de verdad y un OpenRemote simulado.
import type { Db, Queryable } from '../db.ts';
import { GroupError, notFound, ownersOnly } from './errors.ts';
import { LIMITS, can, canChangeRole, canLeave, cleanName, defaultGroupName, displayName, isRole, isUuid } from './rules.ts';
import type { Role } from './rules.ts';
import * as store from './store.ts';
import type { GroupSummaryRow, MemberRow } from './store.ts';
import { diffBoard, groupLinks, isRejection, mergeDiffs, removable, samePair } from './sync.ts';
import type { Diff, LinkerPort, Pair, SyncMode } from './sync.ts';

// La cuenta que hace el pedido, tal como viene en su token de Keycloak
export interface Person {
  sub: string;
  email: string;
  name: string;
  givenName: string;
}

export interface GroupDeps {
  db: Db;
  linker: LinkerPort;
  mode: SyncMode;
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
// Cada cuánto se vuelve a comparar un grupo con OpenRemote cuando alguien entra
const STALE_MINUTES = 10;

const view = (row: GroupSummaryRow): GroupView => ({
  id: row.id, name: row.name, role: row.role, members: row.members, boards: row.boards,
});

// Nombre de la persona como lo ven los demás del grupo
const memberName = (person: Person) => cleanName(person.name, 80) ?? displayName(person);

const boardTaken = () => new GroupError(409, 'board_taken', 'Esta placa ya está vinculada por otra persona.');
const notLinked = () => new GroupError(404, 'not_linked', 'Esa placa no está vinculada a tu cuenta.');
const lastOwner = () => new GroupError(409, 'last_owner', 'El grupo tiene que tener al menos un dueño. Antes, hacé dueña a otra persona.');
const brief = (err: unknown) => String(err instanceof Error ? err.message : err).slice(0, 160);
// OpenRemote contestó, pero no aceptó vincular a quien lo pide
const cloudRefused = () => Object.assign(new Error('OpenRemote no aceptó el vínculo'), { cloud: true });
const badName = () => new GroupError(400, 'bad_name', `El nombre tiene que tener entre 1 y ${LIMITS.nameLength} letras, y no puede llevar links.`);

export type GroupService = ReturnType<typeof createGroupService>;

export function createGroupService(deps: GroupDeps) {
  const { db, linker } = deps;
  const log = deps.log ?? ((line: string) => console.log(`[grupos] ${line}`));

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
      // El corte queda anotado junto con la baja: si OpenRemote no responde
      // ahora, se hace igual cuando vuelva
      await store.revokeLinks(tx, (await store.boardsOf(tx, groupId)).map((assetId) => ({ userId, assetId })));
      await store.touchLinks(tx, groupId);
    });
    // Deja de ver las placas de verdad: OpenRemote le niega el acceso
    await reconcileLater(groupId);
  }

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
    linkBoard, unlinkBoard, moveBoard,
    reconcile, reconcilePending, audit, importLinks,
  };
}
