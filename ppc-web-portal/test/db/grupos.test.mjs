// Grupos contra un PostgreSQL de verdad y un OpenRemote simulado.  npm run test:db
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createDb } from '../../src/lib/server/db.ts';
import { MIGRATIONS, migrate } from '../../src/lib/server/groups/schema.ts';
import { createGroupService } from '../../src/lib/server/groups/service.ts';
import * as store from '../../src/lib/server/groups/store.ts';
import { LIMITS } from '../../src/lib/server/groups/rules.ts';
import { fakeLinker } from './linker.mjs';

const db = createDb(process.env.TEST_DATABASE_URL, { max: 4 });
const person = (sub, givenName, family = 'Prueba') => ({
  sub, givenName, name: `${givenName} ${family}`, email: `${givenName.toLowerCase()}@ejemplo.test`,
});
const ana = person('u-ana', 'Ana');
const beto = person('u-beto', 'Beto');
const caro = person('u-caro', 'Caro');

let linker;
let logs;
const service = (mode = 'report') => createGroupService({ db, linker, mode, log: (line) => logs.push(line) });
// Lo que tiraría el servicio: se compara el código y el estado HTTP
const fails = (promise, code, status) => assert.rejects(promise, (err) => {
  assert.equal(err.code, code, `${err.code}: ${err.message}`);
  if (status) assert.equal(err.status, status);
  return true;
});
// Suma a alguien al grupo como lo hará una invitación aceptada
async function join(groups, groupId, who, role = 'member') {
  await db.transaction(async (tx) => {
    await store.lockGroup(tx, groupId);
    await store.insertMember(tx, { groupId, userId: who.sub, role, name: who.name, email: who.email });
    await store.touchLinks(tx, groupId);
  });
  await groups.reconcile(groupId);
}

before(async () => {
  await migrate(db);
});
beforeEach(async () => {
  await db.query('TRUNCATE groups, group_members, group_boards, revoked_links, invitations, invitation_log, meta CASCADE');
  linker = fakeLinker();
  logs = [];
});
after(() => db.close());

// ── Esquema ─────────────────────────────────────────────────────────────────

test('el esquema se aplica una sola vez, aunque dos procesos arranquen juntos', async () => {
  assert.deepEqual(await migrate(db), []);
  const both = await Promise.all([migrate(db), migrate(db)]);
  assert.deepEqual(both, [[], []]);
  const applied = (await db.query('SELECT id FROM schema_migrations ORDER BY id')).rows.map((r) => r.id);
  assert.deepEqual(applied, MIGRATIONS.map((m) => m.id));
});

test('un cambio de esquema que falla no deja nada a medias', async () => {
  const broken = [...MIGRATIONS, { id: 999, name: 'rota', sql: 'CREATE TABLE a_medias (id int); SELECT * FROM no_existe;' }];
  await assert.rejects(migrate(db, broken));
  assert.equal((await db.query("SELECT to_regclass('a_medias') AS t")).rows[0].t, null);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM schema_migrations WHERE id = 999')).rows[0].n, 0);
});

test('la base no deja un grupo sin dueño ni una placa en dos grupos', async () => {
  const groups = service();
  const a = await groups.createGroup(ana, 'Indoor');
  const b = await groups.createGroup(beto, 'Carpa');
  await assert.rejects(db.query('DELETE FROM group_members WHERE group_id = $1', [a.id]), /sin dueño/);
  await assert.rejects(db.query("UPDATE group_members SET role = 'member' WHERE group_id = $1", [a.id]), /sin dueño/);
  await assert.rejects(db.query("UPDATE group_members SET role = 'viewer' WHERE group_id = $1", [a.id]));
  await db.query("INSERT INTO group_boards (asset_id, group_id, added_by) VALUES ('p1', $1, 'u-ana')", [a.id]);
  await assert.rejects(db.query("INSERT INTO group_boards (asset_id, group_id, added_by) VALUES ('p1', $1, 'u-beto')", [b.id]));
  await assert.rejects(db.query('DELETE FROM groups WHERE id = $1', [a.id]));      // tiene una placa
  await db.query('DELETE FROM groups WHERE id = $1', [b.id]);                       // vacío: se va con sus personas
  assert.equal((await db.query('SELECT count(*)::int AS n FROM group_members WHERE group_id = $1', [b.id])).rows[0].n, 0);
});

// ── Vincular ────────────────────────────────────────────────────────────────

test('la primera placa crea el grupo «Placas de Ana», con Ana dueña', async () => {
  const groups = service();
  const linked = await groups.linkBoard(ana, 'p1');
  assert.equal(linked.created, true);
  assert.deepEqual(linker.owners('p1'), ['u-ana']);
  const mine = await groups.listGroups(ana);
  assert.deepEqual(mine, [{ id: linked.groupId, name: 'Placas de Ana', role: 'owner', members: 1, boards: ['p1'] }]);
  assert.deepEqual(await groups.listGroups(beto), []);
});

test('la segunda placa va al mismo grupo, y vincular de nuevo no cambia nada', async () => {
  const groups = service();
  const first = await groups.linkBoard(ana, 'p1');
  const second = await groups.linkBoard(ana, 'p2');
  assert.equal(second.groupId, first.groupId);
  assert.equal(second.created, false);
  const again = await groups.linkBoard(ana, 'p1');
  assert.deepEqual(again, { groupId: first.groupId, created: false, already: true });
  assert.deepEqual((await groups.listGroups(ana))[0].boards, ['p1', 'p2']);
  assert.deepEqual(linker.all(), ['u-ana p1', 'u-ana p2']);
});

test('una placa de un grupo ajeno no se puede vincular', async () => {
  const groups = service();
  await groups.linkBoard(ana, 'p1');
  await fails(groups.linkBoard(beto, 'p1'), 'board_taken', 409);
  assert.deepEqual(linker.owners('p1'), ['u-ana']);
  assert.deepEqual(await groups.listGroups(beto), []);
});

test('tampoco una que tiene un vínculo suelto de otra cuenta', async () => {
  const groups = service();
  linker.seed('u-ana', 'p1');
  await fails(groups.linkBoard(beto, 'p1'), 'board_taken', 409);
  // La propia sí: pasa a su grupo
  const linked = await groups.linkBoard(ana, 'p1');
  assert.equal(linked.created, true);
  assert.deepEqual(linker.owners('p1'), ['u-ana']);
});

test('si dos personas vinculan la misma placa a la vez, gana una sola', async () => {
  const groups = service();
  const results = await Promise.allSettled([groups.linkBoard(ana, 'p1'), groups.linkBoard(beto, 'p1')]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(results.find((r) => r.status === 'rejected').reason.code, 'board_taken');
  assert.equal(linker.owners('p1').length, 1);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM group_boards')).rows[0].n, 1);
});

test('quien es dueña de varios grupos elige a cuál va la placa', async () => {
  const groups = service();
  const indoor = await groups.createGroup(ana, 'Indoor');
  const carpa = await groups.createGroup(ana, 'Carpa');
  await assert.rejects(groups.linkBoard(ana, 'p1'), (err) => {
    assert.equal(err.code, 'choose_group');
    assert.deepEqual(err.extra.groups, [{ id: indoor.id, name: 'Indoor' }, { id: carpa.id, name: 'Carpa' }]);
    return true;
  });
  assert.deepEqual(linker.all(), []);
  const linked = await groups.linkBoard(ana, 'p1', carpa.id);
  assert.equal(linked.groupId, carpa.id);
  // Ya está en Carpa: pedirla para Indoor no la muda
  await fails(groups.linkBoard(ana, 'p1', indoor.id), 'board_in_other_group', 409);
});

test('no se puede sumar una placa a un grupo ajeno ni a uno donde se es miembro', async () => {
  const groups = service();
  const deAna = await groups.createGroup(ana, 'Indoor');
  await fails(groups.linkBoard(beto, 'p1', deAna.id), 'not_found', 404);
  await join(groups, deAna.id, beto);
  await fails(groups.linkBoard(beto, 'p1', deAna.id), 'owners_only', 403);
  await fails(groups.linkBoard(beto, 'p1', 'no-es-un-id'), 'not_found', 404);
  assert.deepEqual(linker.all(), []);
  // Beto no es dueño de ningún grupo: sin indicar grupo, se crea el suyo
  const own = await groups.linkBoard(beto, 'p1');
  assert.equal(own.created, true);
  assert.notEqual(own.groupId, deAna.id);
});

test('con OpenRemote caído no se vincula, y después se puede reintentar', async () => {
  const groups = service();
  linker.state.down = true;
  await assert.rejects(groups.linkBoard(ana, 'p1'), /OpenRemote/);
  linker.state.down = false;
  assert.equal((await db.query('SELECT count(*)::int AS n FROM group_boards')).rows[0].n, 0);
  // Se cae justo después de anotar la placa en el grupo
  linker.state.failOn = 'linkAsset';
  await assert.rejects(groups.linkBoard(ana, 'p1'), /OpenRemote/);
  linker.state.failOn = null;
  assert.equal((await db.query('SELECT count(*)::int AS n FROM group_boards')).rows[0].n, 0);
  await groups.linkBoard(ana, 'p1');
  assert.deepEqual(linker.owners('p1'), ['u-ana']);
});

// ── Desvincular ─────────────────────────────────────────────────────────────

test('desvincular saca la placa a todo el grupo y la deja libre', async () => {
  const groups = service();
  const { groupId } = await groups.linkBoard(ana, 'p1');
  await groups.linkBoard(ana, 'p2');
  await join(groups, groupId, beto);
  assert.deepEqual(linker.owners('p1'), ['u-ana', 'u-beto']);
  await groups.unlinkBoard(ana, 'p1');
  assert.deepEqual(linker.owners('p1'), []);
  assert.deepEqual(linker.owners('p2'), ['u-ana', 'u-beto']);
  assert.deepEqual((await groups.listGroups(beto))[0].boards, ['p2']);
  // Queda libre: la puede vincular otra persona
  await groups.linkBoard(caro, 'p1');
  assert.deepEqual(linker.owners('p1'), ['u-caro']);
});

test('desvincular es cosa de dueños', async () => {
  const groups = service();
  const { groupId } = await groups.linkBoard(ana, 'p1');
  await join(groups, groupId, beto);
  await fails(groups.unlinkBoard(beto, 'p1'), 'owners_only', 403);
  await fails(groups.unlinkBoard(caro, 'p1'), 'not_linked', 404);
  await fails(groups.unlinkBoard(ana, 'no-existe'), 'not_linked', 404);
  assert.deepEqual(linker.owners('p1'), ['u-ana', 'u-beto']);
});

test('un vínculo suelto, de antes de los grupos, lo suelta su cuenta', async () => {
  const groups = service();
  linker.seed('u-ana', 'p9');
  await fails(groups.unlinkBoard(beto, 'p9'), 'not_linked', 404);
  await groups.unlinkBoard(ana, 'p9');
  assert.deepEqual(linker.owners('p9'), []);
});

test('con OpenRemote caído no se desvincula nada', async () => {
  const groups = service();
  await groups.linkBoard(ana, 'p1');
  linker.state.down = true;
  await assert.rejects(groups.unlinkBoard(ana, 'p1'), /OpenRemote/);
  linker.state.down = false;
  assert.deepEqual((await groups.listGroups(ana))[0].boards, ['p1']);
  assert.deepEqual(linker.owners('p1'), ['u-ana']);
});

// ── Grupos ──────────────────────────────────────────────────────────────────

test('crear, renombrar y eliminar un grupo', async () => {
  const groups = service();
  const created = await groups.createGroup(ana, '  Indoor   del fondo ');
  assert.deepEqual(created, { id: created.id, name: 'Indoor del fondo', role: 'owner', members: 1, boards: [] });
  await fails(groups.createGroup(ana, ''), 'bad_name', 400);
  await fails(groups.createGroup(ana, 'x'.repeat(61)), 'bad_name', 400);
  await fails(groups.createGroup(ana, 'mirá http://malo.example'), 'bad_name', 400);
  assert.deepEqual(await groups.renameGroup(ana, created.id, 'Carpa 2'), { id: created.id, name: 'Carpa 2' });
  await fails(groups.renameGroup(ana, created.id, '<b>'), 'bad_name', 400);
  await fails(groups.renameGroup(beto, created.id, 'Mío'), 'not_found', 404);
  await join(groups, created.id, beto);
  await fails(groups.renameGroup(beto, created.id, 'Mío'), 'owners_only', 403);
  await fails(groups.deleteGroup(beto, created.id), 'owners_only', 403);
  assert.equal((await groups.listGroups(beto))[0].name, 'Carpa 2');
  await groups.deleteGroup(ana, created.id);
  assert.deepEqual(await groups.listGroups(ana), []);
  assert.deepEqual(await groups.listGroups(beto), []);
  await fails(groups.deleteGroup(ana, created.id), 'not_found', 404);
});

test('un grupo con placas no se elimina', async () => {
  const groups = service();
  const { groupId } = await groups.linkBoard(ana, 'p1');
  await fails(groups.deleteGroup(ana, groupId), 'has_boards', 409);
  await groups.unlinkBoard(ana, 'p1');
  await groups.deleteGroup(ana, groupId);
});

test('una persona puede ser dueña de hasta 20 grupos', async () => {
  const groups = service();
  for (let i = 0; i < LIMITS.ownedGroups; i += 1) await groups.createGroup(ana, `Grupo ${i + 1}`);
  await fails(groups.createGroup(ana, 'Uno más'), 'too_many_groups', 409);
  await groups.createGroup(beto, 'El de Beto');
});

// ── Personas ────────────────────────────────────────────────────────────────

test('todos ven quiénes están; el email, sólo los dueños', async () => {
  const groups = service();
  const group = await groups.createGroup(ana, 'Indoor');
  await join(groups, group.id, beto);
  const forOwner = await groups.listMembers(ana, group.id);
  assert.deepEqual(forOwner.map(({ since, ...m }) => m), [
    { userId: 'u-ana', name: 'Ana Prueba', role: 'owner', you: true, email: 'ana@ejemplo.test' },
    { userId: 'u-beto', name: 'Beto Prueba', role: 'member', you: false, email: 'beto@ejemplo.test' },
  ]);
  const forMember = await groups.listMembers(beto, group.id);
  assert.deepEqual(forMember.map(({ since, ...m }) => m), [
    { userId: 'u-ana', name: 'Ana Prueba', role: 'owner', you: false },
    { userId: 'u-beto', name: 'Beto Prueba', role: 'member', you: true },
  ]);
  await fails(groups.listMembers(caro, group.id), 'not_found', 404);
  await fails(groups.listMembers(ana, 'cualquier-cosa'), 'not_found', 404);
});

test('el nombre y el email de cada persona se ponen al día cuando entra', async () => {
  const groups = service();
  const group = await groups.createGroup(ana, 'Indoor');
  await groups.listGroups({ ...ana, name: 'Ana María Prueba', email: 'anamaria@ejemplo.test' });
  const [me] = await groups.listMembers(ana, group.id);
  assert.equal(me.name, 'Ana María Prueba');
  assert.equal(me.email, 'anamaria@ejemplo.test');
});

test('el último dueño no puede salir ni bajarse el rol', async () => {
  const groups = service();
  const group = await groups.createGroup(ana, 'Indoor');
  await fails(groups.removeMember(ana, group.id, ana.sub), 'last_owner', 409);
  await fails(groups.setMemberRole(ana, group.id, ana.sub, 'member'), 'last_owner', 409);
  await join(groups, group.id, beto);
  await fails(groups.removeMember(ana, group.id, ana.sub), 'last_owner', 409);     // Beto es miembro, no dueño
  await groups.setMemberRole(ana, group.id, beto.sub, 'owner');
  await groups.setMemberRole(ana, group.id, ana.sub, 'member');                     // ahora sí
  await fails(groups.setMemberRole(ana, group.id, beto.sub, 'member'), 'owners_only', 403);
  await fails(groups.setMemberRole(beto, group.id, beto.sub, 'member'), 'last_owner', 409);
  await fails(groups.setMemberRole(beto, group.id, ana.sub, 'jefa'), 'bad_role', 400);
  await fails(groups.setMemberRole(beto, group.id, caro.sub, 'owner'), 'no_member', 404);
});

test('si dos dueños se van a la vez, uno se queda', async () => {
  const groups = service();
  const group = await groups.createGroup(ana, 'Indoor');
  await join(groups, group.id, beto, 'owner');
  const results = await Promise.allSettled([
    groups.removeMember(ana, group.id, ana.sub), groups.removeMember(beto, group.id, beto.sub),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(results.find((r) => r.status === 'rejected').reason.code, 'last_owner');
  assert.equal((await db.query("SELECT count(*)::int AS n FROM group_members WHERE group_id = $1 AND role = 'owner'", [group.id])).rows[0].n, 1);
});

test('quitar a alguien le saca las placas en OpenRemote, también en modo report', async () => {
  for (const mode of ['report', 'apply']) {
    await db.query('TRUNCATE groups, group_members, group_boards, revoked_links, invitations, invitation_log, meta CASCADE');
    linker = fakeLinker();
    const groups = service(mode);
    const { groupId } = await groups.linkBoard(ana, 'p1');
    await groups.linkBoard(ana, 'p2');
    await join(groups, groupId, beto);
    await join(groups, groupId, caro);
    assert.deepEqual(linker.owners('p2'), ['u-ana', 'u-beto', 'u-caro']);
    await fails(groups.removeMember(beto, groupId, caro.sub), 'owners_only', 403);
    await fails(groups.removeMember(ana, groupId, 'u-nadie'), 'no_member', 404);
    await groups.removeMember(ana, groupId, beto.sub);
    assert.deepEqual(linker.owners('p1'), ['u-ana', 'u-caro'], mode);
    assert.deepEqual(linker.owners('p2'), ['u-ana', 'u-caro'], mode);
    assert.deepEqual(await groups.listGroups(beto), []);
    // Salir: lo hace cualquiera, por sí mismo
    await groups.removeMember(caro, groupId, caro.sub);
    assert.deepEqual(linker.all(), ['u-ana p1', 'u-ana p2'], mode);
    assert.equal((await groups.listGroups(ana))[0].members, 1);
  }
});

test('si OpenRemote está caído al quitar a alguien, se completa solo cuando vuelve (en los dos modos)', async () => {
  for (const mode of ['report', 'apply']) {
    await db.query('TRUNCATE groups, group_members, group_boards, revoked_links, invitations, invitation_log, meta CASCADE');
    linker = fakeLinker();
    const groups = service(mode);
    const { groupId } = await groups.linkBoard(ana, 'p1');
    await groups.linkBoard(ana, 'p2');
    await join(groups, groupId, beto);
    linker.state.down = true;
    await groups.removeMember(ana, groupId, beto.sub);          // no falla: Beto ya no está en el grupo
    assert.deepEqual(await groups.listGroups(beto), []);
    assert.deepEqual(linker.owners('p1'), ['u-ana', 'u-beto']); // pero OpenRemote todavía no se enteró
    assert.equal(await groups.reconcilePending(), 0, mode);     // sigue caído
    linker.state.down = false;
    assert.equal(await groups.reconcilePending(), 1, mode);
    assert.deepEqual(linker.all(), ['u-ana p1', 'u-ana p2'], mode);
    assert.equal(await groups.reconcilePending(), 0, mode);     // ya no queda nada pendiente
    assert.equal((await db.query('SELECT count(*)::int AS n FROM revoked_links')).rows[0].n, 0, mode);
  }
});

test('la baja queda anotada en la base: se cumple aunque el portal se reinicie en el medio', async () => {
  const before = service('report');
  const { groupId } = await before.linkBoard(ana, 'p1');
  await join(before, groupId, beto);
  linker.state.down = true;
  await before.removeMember(ana, groupId, beto.sub);
  linker.state.down = false;
  // Otro proceso, sin nada en memoria del anterior
  const after = service('report');
  assert.equal(await after.reconcilePending(), 1);
  assert.deepEqual(linker.owners('p1'), ['u-ana']);
});

test('modo report: se le corta a quien se quitó, y sólo eso; lo demás que sobra se informa', async () => {
  const groups = service('report');
  const { groupId } = await groups.linkBoard(ana, 'p1');
  await join(groups, groupId, beto);
  linker.seed('u-intruso', 'p1');
  await groups.removeMember(ana, groupId, beto.sub);
  assert.deepEqual(linker.owners('p1'), ['u-ana', 'u-intruso']);
});

test('quien vuelve al grupo antes de que se le corte el acceso, no lo pierde', async () => {
  const groups = service('report');
  const { groupId } = await groups.linkBoard(ana, 'p1');
  await join(groups, groupId, beto);
  linker.state.down = true;
  await groups.removeMember(ana, groupId, beto.sub);
  linker.state.down = false;
  await join(groups, groupId, beto);                            // lo invitan de nuevo y acepta
  assert.deepEqual(linker.owners('p1'), ['u-ana', 'u-beto']);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM revoked_links')).rows[0].n, 0);
  await groups.reconcile(groupId);
  assert.deepEqual(linker.owners('p1'), ['u-ana', 'u-beto']);
});

test('un corte pendiente no persigue a la placa cuando pasa a otra persona', async () => {
  const groups = service('report');
  const { groupId } = await groups.linkBoard(ana, 'p1');
  await join(groups, groupId, beto);
  linker.state.failOn = 'unlinkAsset';
  await groups.removeMember(ana, groupId, beto.sub);            // queda anotado: Beto no tiene que ver p1
  linker.state.failOn = null;
  await groups.unlinkBoard(ana, 'p1');                          // la placa queda libre
  assert.deepEqual(linker.owners('p1'), []);
  await groups.linkBoard(beto, 'p1');                           // y ahora es de Beto
  await groups.reconcilePending();
  assert.deepEqual(linker.owners('p1'), ['u-beto']);
});

// ── Cuando OpenRemote rechaza un pedido en particular ──────────────────────

test('primero se quita y después se agrega, y un pedido rechazado no frena a los demás', async () => {
  const groups = service('report');
  const { groupId } = await groups.linkBoard(ana, 'p1');
  await join(groups, groupId, beto);
  await join(groups, groupId, caro);
  // La cuenta de Beto ya no existe en OpenRemote: vincularlo da 403 siempre
  linker.state.reject = (operation, userId) => operation === 'linkAsset' && userId === 'u-beto';
  linker.remove('u-beto', 'p1');
  linker.state.calls.length = 0;
  await groups.removeMember(ana, groupId, caro.sub);
  assert.deepEqual(linker.owners('p1'), ['u-ana']);             // a Caro se le cortó igual
  assert.deepEqual(linker.state.calls, [['unlink', 'u-caro', 'p1']]);
  // Sigue pendiente (falta Beto), sin dar por perdido el corte ya hecho
  assert.equal((await db.query('SELECT count(*)::int AS n FROM groups WHERE links_version > links_synced')).rows[0].n, 1);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM revoked_links')).rows[0].n, 0);
  logs.length = 0;
  const result = await groups.reconcile(groupId);
  assert.deepEqual(result.failed, [{ userId: 'u-beto', assetId: 'p1' }]);
  // Mientras siga igual, se dice una sola vez en el registro
  await groups.reconcile(groupId);
  await groups.reconcilePending();
  assert.equal(logs.filter((line) => /1 cambios que OpenRemote no aceptó/.test(line)).length, 1);
  // Cuando la cuenta vuelve a existir, se completa
  linker.state.reject = null;
  assert.equal(await groups.reconcilePending(), 1);
  assert.deepEqual(linker.owners('p1'), ['u-ana', 'u-beto']);
});

test('se puede vincular una placa aunque OpenRemote rechace a otra persona del grupo', async () => {
  const groups = service();
  const { groupId } = await groups.linkBoard(ana, 'p1');
  await join(groups, groupId, beto);
  linker.state.reject = (operation, userId) => operation === 'linkAsset' && userId === 'u-beto';
  const linked = await groups.linkBoard(ana, 'p2');
  assert.equal(linked.groupId, groupId);
  assert.deepEqual(linker.owners('p2'), ['u-ana']);
  assert.deepEqual((await groups.listGroups(ana))[0].boards, ['p1', 'p2']);
});

test('si no se puede vincular a quien la pide, la placa queda libre y sin vínculos a medias', async () => {
  const groups = service();
  const { groupId } = await groups.linkBoard(ana, 'p1');
  await join(groups, groupId, beto);
  for (const [status, reason] of [[403, 'rechazo'], [0, 'sin respuesta']]) {
    // A Beto lo vincula; el pedido de Ana falla
    linker.state.before = async (operation, userId) => {
      if (operation === 'linkAsset' && userId === 'u-ana') throw Object.assign(new Error(`OpenRemote linkAsset: ${reason}`), { status, cloud: true });
    };
    await assert.rejects(groups.linkBoard(ana, 'p2'), (err) => err.cloud === true, reason);
    linker.state.before = null;
    assert.deepEqual(linker.owners('p2'), [], reason);
    assert.deepEqual((await groups.listGroups(ana))[0].boards, ['p1'], reason);
  }
  // Y se puede reintentar
  await groups.linkBoard(ana, 'p2');
  assert.deepEqual(linker.owners('p2'), ['u-ana', 'u-beto']);
});

test('una placa que OpenRemote no deja leer no frena a las otras del grupo', async () => {
  const groups = service();
  const { groupId } = await groups.linkBoard(ana, 'p1');
  await groups.linkBoard(ana, 'p2');
  // p1 se borró en OpenRemote: preguntar por ella da 403
  linker.state.reject = (operation, userId, assetId) => assetId === 'p1';
  await join(groups, groupId, beto).catch(() => undefined);
  assert.deepEqual(linker.owners('p2'), ['u-ana', 'u-beto']);
  const result = await groups.reconcile(groupId);
  assert.deepEqual(result.unread, ['p1']);
  const audit = await groups.audit();
  assert.deepEqual([audit.boards, audit.unread], [2, ['p1']]);
  // Y vincular otra placa en ese grupo sigue andando
  await groups.linkBoard(ana, 'p3');
  assert.deepEqual(linker.owners('p3'), ['u-ana', 'u-beto']);
});

// ── De a uno por grupo ──────────────────────────────────────────────────────

// Deja en espera los pedidos a OpenRemote hasta que se lo suelte
function gate() {
  let open;
  const opened = new Promise((resolve) => { open = resolve; });
  return { wait: () => opened, open };
}

test('entrar varias veces seguidas no apila comparaciones con OpenRemote', async () => {
  const groups = service();
  const { groupId } = await groups.linkBoard(ana, 'p1');
  await db.query('UPDATE groups SET links_checked_at = NULL WHERE id = $1', [groupId]);
  const slow = gate();
  linker.state.before = (operation) => (operation === 'assetOwners' ? slow.wait() : undefined);
  linker.state.reads.length = 0;
  for (let i = 0; i < 5; i += 1) await groups.listGroups(ana);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(linker.state.reads.length, 1);
  slow.open();
  linker.state.before = null;
  await groups.reconcile(groupId);
  // Recién comparado: entrar de nuevo no vuelve a preguntar
  linker.state.reads.length = 0;
  await groups.listGroups(ana);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(linker.state.reads.length, 0);
});

test('con OpenRemote caído tampoco: el intento fallido cuenta como comparación hecha', async () => {
  const groups = service();
  const { groupId } = await groups.linkBoard(ana, 'p1');
  await db.query('UPDATE groups SET links_checked_at = NULL WHERE id = $1', [groupId]);
  linker.state.down = true;
  linker.state.reads.length = 0;
  for (let i = 0; i < 4; i += 1) {
    await groups.listGroups(ana);
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  assert.equal(linker.state.reads.length, 1);
  assert.equal(logs.filter((line) => /quedan pendientes \(OpenRemote assetOwners: sin respuesta\)/.test(line)).length, 1);
});

test('dos vueltas de pendientes a la vez son una sola', async () => {
  const groups = service('apply');
  const { groupId } = await groups.linkBoard(ana, 'p1');
  await join(groups, groupId, beto);
  linker.state.down = true;
  await groups.removeMember(ana, groupId, beto.sub);
  linker.state.down = false;
  linker.state.reads.length = 0;
  const [first, second] = await Promise.all([groups.reconcilePending(), groups.reconcilePending()]);
  assert.deepEqual([first, second], [1, 1]);
  assert.equal(linker.state.reads.length, 1);
});

test('el id del grupo vale igual en mayúsculas', async () => {
  const groups = service();
  const { groupId } = await groups.linkBoard(ana, 'p1');
  const shouting = groupId.toUpperCase();
  assert.deepEqual(await groups.renameGroup(ana, shouting, 'Indoor'), { id: groupId, name: 'Indoor' });
  assert.equal((await groups.listMembers(ana, shouting)).length, 1);
  assert.deepEqual(await groups.reconcile(shouting), { added: [], removed: [], left: [], failed: [], unread: [] });
  assert.deepEqual(await groups.linkBoard(ana, 'p1', shouting), { groupId, created: false, already: true });
});

// ── Mover ───────────────────────────────────────────────────────────────────

test('mover una placa: la ven los del grupo nuevo y dejan de verla los del viejo', async () => {
  const groups = service();
  const indoor = await groups.createGroup(ana, 'Indoor');
  const carpa = await groups.createGroup(ana, 'Carpa');
  await groups.linkBoard(ana, 'p1', indoor.id);
  await join(groups, indoor.id, beto);
  await join(groups, carpa.id, caro);
  assert.deepEqual(linker.owners('p1'), ['u-ana', 'u-beto']);
  await groups.moveBoard(ana, 'p1', carpa.id);
  assert.deepEqual(linker.owners('p1'), ['u-ana', 'u-caro']);
  const mine = await groups.listGroups(ana);
  assert.deepEqual(mine.map((g) => [g.name, g.boards]), [['Indoor', []], ['Carpa', ['p1']]]);
  await groups.moveBoard(ana, 'p1', carpa.id);                 // al mismo: nada
  assert.deepEqual(linker.owners('p1'), ['u-ana', 'u-caro']);
});

test('para mover hay que ser dueño de los dos grupos', async () => {
  const groups = service();
  const deAna = await groups.createGroup(ana, 'Indoor');
  const deBeto = await groups.createGroup(beto, 'Carpa');
  await groups.linkBoard(ana, 'p1', deAna.id);
  await fails(groups.moveBoard(ana, 'p1', deBeto.id), 'not_found', 404);
  await join(groups, deBeto.id, ana);
  await fails(groups.moveBoard(ana, 'p1', deBeto.id), 'owners_only', 403);
  await fails(groups.moveBoard(beto, 'p1', deBeto.id), 'not_found', 404);
  await fails(groups.moveBoard(ana, 'no-existe', deAna.id), 'not_linked', 404);
  assert.deepEqual(linker.owners('p1'), ['u-ana']);
});

test('mudar corta sólo el vínculo de esa placa a quien no está en el grupo nuevo', async () => {
  const groups = service('report');
  const indoor = await groups.createGroup(ana, 'Indoor');
  const carpa = await groups.createGroup(ana, 'Carpa');
  await groups.linkBoard(ana, 'p1', indoor.id);
  await groups.linkBoard(ana, 'p2', carpa.id);
  await join(groups, indoor.id, beto);
  linker.seed('u-beto', 'p2');                                   // de más en el grupo nuevo, hecho a mano
  linker.seed('u-intruso', 'p1');
  await groups.moveBoard(ana, 'p1', carpa.id);
  assert.deepEqual(linker.owners('p1'), ['u-ana', 'u-intruso']); // a Beto se le cortó p1
  assert.deepEqual(linker.owners('p2'), ['u-ana', 'u-beto']);    // lo otro, en modo report, sólo se informa
});

test('mudar con OpenRemote caído: queda hecho, y los vínculos se acomodan cuando vuelve', async () => {
  const groups = service('report');
  const indoor = await groups.createGroup(ana, 'Indoor');
  const carpa = await groups.createGroup(ana, 'Carpa');
  await groups.linkBoard(ana, 'p1', indoor.id);
  await join(groups, indoor.id, beto);
  await join(groups, carpa.id, caro);
  linker.state.down = true;
  await groups.moveBoard(ana, 'p1', carpa.id);
  assert.deepEqual(linker.owners('p1'), ['u-ana', 'u-beto']);
  linker.state.down = false;
  // Pendiente quedó el grupo nuevo; el viejo, ya sin placas, no tenía nada que pedirle a OpenRemote
  assert.equal(await groups.reconcilePending(), 1);
  assert.deepEqual(linker.owners('p1'), ['u-ana', 'u-caro']);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM revoked_links')).rows[0].n, 0);
});

test('una mudanza no se cruza con una puesta al día del grupo viejo que venía de antes', async () => {
  const groups = service('apply');
  const indoor = await groups.createGroup(ana, 'Indoor');
  const carpa = await groups.createGroup(ana, 'Carpa');
  await groups.linkBoard(ana, 'p1', indoor.id);
  await join(groups, indoor.id, beto);
  await join(groups, carpa.id, caro);
  // Una puesta al día de Indoor queda detenida justo cuando va a preguntar por p1
  const slow = gate();
  let held = false;
  linker.state.before = (operation) => {
    if (operation !== 'assetOwners' || held) return undefined;
    held = true;
    return slow.wait();
  };
  const old = groups.reconcile(indoor.id);
  await new Promise((resolve) => setTimeout(resolve, 50));
  const move = groups.moveBoard(ana, 'p1', carpa.id);
  await new Promise((resolve) => setTimeout(resolve, 50));
  slow.open();
  await Promise.all([old, move]);
  // Quedó como dice el grupo nuevo: la puesta al día vieja no repuso a Beto ni sacó a Caro
  assert.deepEqual(linker.owners('p1'), ['u-ana', 'u-caro']);
});

test('desvincular espera su turno y vuelve a mirar: si mientras tanto la mudaron, no toca nada', async () => {
  const groups = service('apply');
  const indoor = await groups.createGroup(ana, 'Indoor');
  await join(groups, indoor.id, beto, 'owner');
  const carpa = await groups.createGroup(beto, 'Carpa');
  await groups.linkBoard(ana, 'p1', indoor.id);
  await join(groups, carpa.id, caro);
  const slow = gate();
  let held = false;
  linker.state.before = (operation) => {
    if (operation !== 'assetOwners' || held) return undefined;
    held = true;
    return slow.wait();
  };
  const busy = groups.reconcile(indoor.id);                      // el grupo está ocupado
  await new Promise((resolve) => setTimeout(resolve, 50));
  const move = groups.moveBoard(beto, 'p1', carpa.id);           // Beto la muda a su grupo
  await new Promise((resolve) => setTimeout(resolve, 50));
  const unlink = groups.unlinkBoard(ana, 'p1');                  // Ana, que todavía la ve en Indoor, la desvincula
  await new Promise((resolve) => setTimeout(resolve, 50));
  slow.open();
  await Promise.all([busy, move]);
  await fails(unlink, 'not_linked', 404);
  assert.deepEqual(linker.owners('p1'), ['u-beto', 'u-caro']);
  assert.deepEqual((await groups.listGroups(beto)).map((g) => [g.name, g.boards]), [['Indoor', []], ['Carpa', ['p1']]]);
});

// ── Vínculos en OpenRemote ──────────────────────────────────────────────────

test('modo report: agrega lo que falta y sólo informa lo que sobra', async () => {
  const groups = service('report');
  const { groupId } = await groups.linkBoard(ana, 'p1');
  linker.remove('u-ana', 'p1');          // alguien lo borró a mano
  linker.seed('u-intruso', 'p1');        // y agregó otro
  const result = await groups.reconcile(groupId);
  assert.deepEqual(result.added, [{ userId: 'u-ana', assetId: 'p1' }]);
  assert.deepEqual(result.removed, []);
  assert.deepEqual(result.left, [{ userId: 'u-intruso', assetId: 'p1' }]);
  assert.deepEqual(linker.owners('p1'), ['u-ana', 'u-intruso']);
  assert.match(logs.at(-1), /1 vínculos agregados, 1 de más sin borrar \(modo report\)/);
});

test('modo apply: un vínculo hecho a mano en una placa de un grupo se borra', async () => {
  const groups = service('apply');
  const { groupId } = await groups.linkBoard(ana, 'p1');
  linker.seed('u-intruso', 'p1');
  linker.seed('u-intruso', 'p-suelta');  // esta placa no está en ningún grupo: no se toca
  const result = await groups.reconcile(groupId);
  assert.deepEqual(result.removed, [{ userId: 'u-intruso', assetId: 'p1' }]);
  assert.deepEqual(linker.all(), ['u-ana p1', 'u-intruso p-suelta']);
  // Sin diferencias no hace ni un cambio
  linker.state.calls.length = 0;
  assert.deepEqual(await groups.reconcile(groupId), { added: [], removed: [], left: [], failed: [], unread: [] });
  assert.deepEqual(linker.state.calls, []);
});

test('la comparación general no cambia nada y cuenta todo', async () => {
  const groups = service('apply');
  await groups.linkBoard(ana, 'p1');
  await groups.linkBoard(beto, 'p2');
  assert.deepEqual(await groups.audit(), { groups: 2, boards: 2, missing: [], extra: [], loose: [], unread: [] });
  linker.remove('u-ana', 'p1');
  linker.seed('u-intruso', 'p2');
  linker.seed('u-caro', 'p-suelta');
  linker.state.calls.length = 0;
  const audit = await groups.audit();
  assert.deepEqual(audit.missing, [{ userId: 'u-ana', assetId: 'p1' }]);
  assert.deepEqual(audit.extra, [{ userId: 'u-intruso', assetId: 'p2' }]);
  assert.deepEqual(audit.loose, [{ userId: 'u-caro', assetId: 'p-suelta' }]);
  assert.deepEqual(linker.state.calls, []);
});

// ── Migración de los vínculos que ya existían ───────────────────────────────

test('los vínculos de antes pasan a grupos sin tocar OpenRemote', async () => {
  const groups = service('apply');
  for (const asset of ['p1', 'p2', 'p3']) linker.seed('u-ana', asset);
  linker.seed('u-beto', 'p4');
  assert.deepEqual(await groups.importLinks(), { status: 'imported', accounts: 2, groups: 2, boards: 4 });
  assert.deepEqual(linker.state.calls, []);
  // Cada cuenta ve lo mismo que antes
  const audit = await groups.audit();
  assert.deepEqual([audit.groups, audit.boards, audit.missing, audit.extra, audit.loose], [2, 4, [], [], []]);
  // El grupo toma el nombre de su dueña cuando entra
  assert.equal((await db.query('SELECT count(*)::int AS n FROM groups WHERE auto_named')).rows[0].n, 2);
  const mine = await groups.listGroups(ana);
  assert.deepEqual(mine.map((g) => [g.name, g.role, g.members, g.boards]), [['Placas de Ana', 'owner', 1, ['p1', 'p2', 'p3']]]);
  assert.equal((await groups.listMembers(ana, mine[0].id))[0].email, 'ana@ejemplo.test');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM groups WHERE auto_named')).rows[0].n, 1);
  // Y sigue funcionando como siempre: desvincular y volver a vincular
  await groups.unlinkBoard(ana, 'p2');
  assert.deepEqual(linker.owners('p2'), []);
  assert.equal((await groups.linkBoard(ana, 'p2')).groupId, mine[0].id);
});

test('la migración se puede correr de nuevo sin duplicar nada', async () => {
  const groups = service();
  linker.seed('u-ana', 'p1');
  assert.equal((await groups.importLinks()).status, 'imported');
  linker.seed('u-beto', 'p2');           // un vínculo que aparece después no se importa: ya se hizo
  assert.deepEqual(await groups.importLinks(), { status: 'done-before' });
  const both = await Promise.all([service().importLinks(), service().importLinks()]);
  assert.deepEqual(both, [{ status: 'done-before' }, { status: 'done-before' }]);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM groups')).rows[0].n, 1);
});

test('dos procesos que migran a la vez no duplican los grupos', async () => {
  linker.seed('u-ana', 'p1');
  linker.seed('u-ana', 'p2');
  const results = await Promise.all([service().importLinks(), service().importLinks()]);
  assert.deepEqual(results.map((r) => r.status).sort(), ['done-before', 'imported']);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM groups')).rows[0].n, 1);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM group_boards')).rows[0].n, 2);
});

test('si una placa está vinculada a más de una cuenta, la migración se detiene y lo informa', async () => {
  const groups = service();
  linker.seed('u-ana', 'p1');
  linker.seed('u-beto', 'p1');
  linker.seed('u-ana', 'p2');
  assert.deepEqual(await groups.importLinks(), { status: 'conflict', shared: ['p1'] });
  assert.equal((await db.query('SELECT count(*)::int AS n FROM groups')).rows[0].n, 0);
  assert.match(logs.at(-1), /no se importaron los vínculos: 1 placas están vinculadas a más de una cuenta \(p1\)/);
  // Resuelto a mano, la próxima vez sí
  linker.remove('u-beto', 'p1');
  assert.equal((await groups.importLinks()).status, 'imported');
});

test('con OpenRemote caído la migración no se da por hecha', async () => {
  const groups = service();
  linker.seed('u-ana', 'p1');
  linker.state.down = true;
  await assert.rejects(groups.importLinks(), /OpenRemote/);
  linker.state.down = false;
  assert.equal((await groups.importLinks()).status, 'imported');
});
