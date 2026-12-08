// Invitaciones contra un PostgreSQL de verdad y un OpenRemote simulado.  npm run test:db
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createDb } from '../../src/lib/server/db.ts';
import { migrate } from '../../src/lib/server/groups/schema.ts';
import { createGroupService } from '../../src/lib/server/groups/service.ts';
import { LIMITS } from '../../src/lib/server/groups/rules.ts';
import { hashToken, isToken } from '../../src/lib/server/groups/tokens.ts';
import { fakeLinker } from './linker.mjs';

const db = createDb(process.env.TEST_DATABASE_URL, { max: 4 });
const person = (sub, givenName, email = `${givenName.toLowerCase()}@ejemplo.test`) => ({
  sub, givenName, name: `${givenName} Prueba`, email,
});
const ana = person('u-ana', 'Ana');
const beto = person('u-beto', 'Beto');
const caro = person('u-caro', 'Caro');

let linker;
let logs;
let sent;
const service = (options = {}) => createGroupService({ db, linker, mode: 'apply', log: (line) => logs.push(line), ...options });
const fails = (promise, code, status) => assert.rejects(promise, (err) => {
  assert.equal(err.code, code, `${err.code}: ${err.message}`);
  if (status) assert.equal(err.status, status);
  return true;
});
const rows = async (sql, params) => (await db.query(sql, params)).rows;
const count = async (sql, params) => (await rows(sql, params))[0].n;
// Ana con un grupo y una placa: lo mínimo para poder invitar
async function anaWithBoard(groups) {
  const { groupId } = await groups.linkBoard(ana, 'p1');
  return groupId;
}
// Se invita como miembro; a dueño se pasa después, ya dentro del grupo
async function joinAsOwner(groups, groupId, who, inviter = ana) {
  const { token } = await groups.invite(inviter, groupId, who.email, 'member');
  await groups.acceptInvitation(who, token);
  await groups.setMemberRole(inviter, groupId, who.sub, 'owner');
}
// Como si las invitaciones de la última hora se hubieran mandado antes
const forgetLastHour = () => db.query("UPDATE invitation_log SET created_at = created_at - interval '61 minutes'");

before(async () => {
  await migrate(db);
});
beforeEach(async () => {
  await db.query('TRUNCATE groups, group_members, group_boards, revoked_links, invitations, invitation_log, meta CASCADE');
  linker = fakeLinker();
  logs = [];
  sent = [];
});
after(() => db.close());

// ── Invitar ─────────────────────────────────────────────────────────────────

test('invitar deja una invitación pendiente; en la base queda el hash y no el token', async () => {
  const groups = service();
  const groupId = await anaWithBoard(groups);
  const issued = await groups.invite(ana, groupId, '  Beto@Ejemplo.TEST ', 'member');
  assert.equal(isToken(issued.token), true);
  assert.equal(issued.mail, 'off');
  assert.equal(issued.invitation.email, 'beto@ejemplo.test');
  assert.equal(issued.invitation.role, 'member');
  assert.equal(issued.invitation.invitedBy, 'Ana Prueba');
  assert.equal(issued.invitation.expired, false);
  const days = (new Date(issued.invitation.expiresAt) - new Date(issued.invitation.createdAt)) / 86_400_000;
  assert.equal(Math.round(days), LIMITS.invitationDays);

  const [row] = await rows('SELECT * FROM invitations');
  assert.equal(row.token_hash, hashToken(issued.token));
  assert.equal(JSON.stringify(row).includes(issued.token), false);
  assert.deepEqual(await groups.listInvitations(ana, groupId), { invitations: [issued.invitation], mail: false, roles: ['member'] });
  // Invitar no suma a nadie ni toca OpenRemote
  assert.equal((await groups.listMembers(ana, groupId)).length, 1);
  assert.deepEqual(linker.all(), ['u-ana p1']);
});

test('el email y el rol se revisan', async () => {
  const groups = service();
  const groupId = await anaWithBoard(groups);
  for (const bad of ['', 'beto', 'beto@', '@ejemplo.test', 'beto@ejemplo', 'be to@ejemplo.test', 'beto@ejemplo.test, caro@ejemplo.test', null, 7]) {
    await fails(groups.invite(ana, groupId, bad, 'member'), 'bad_email', 400);
  }
  await fails(groups.invite(ana, groupId, beto.email, 'admin'), 'bad_role', 400);
  assert.equal(await count('SELECT count(*)::int AS n FROM invitations'), 0);
  assert.equal(await count('SELECT count(*)::int AS n FROM invitation_log'), 0);
});

test('con emails verificados se invita también como dueño, y unirse pide el email verificado', async () => {
  const groups = service({ verifiedEmails: true });
  const groupId = await anaWithBoard(groups);
  assert.deepEqual([...(await groups.listInvitations(ana, groupId)).roles], ['member', 'owner']);
  const { token } = await groups.invite(ana, groupId, beto.email, 'owner');

  // La cuenta invitada, sin el email verificado: ve la invitación pero no se une
  const unverified = { ...beto, emailVerified: false };
  const seen = await groups.lookupInvitation(token, unverified);
  assert.equal(seen.state, 'pending');
  assert.equal(seen.role, 'owner');
  assert.equal(seen.yours, true);
  assert.equal(seen.unverified, true);
  await fails(groups.acceptInvitation(unverified, token), 'email_unverified', 403);
  assert.equal(await count("SELECT count(*)::int AS n FROM invitations WHERE status = 'pending'"), 1);
  assert.equal(await count('SELECT count(*)::int AS n FROM group_members'), 1);

  // Otra cuenta sigue viendo que no es para ella (no que le falta verificar)
  const other = { ...caro, emailVerified: false };
  assert.equal((await groups.lookupInvitation(token, other)).unverified, false);
  await fails(groups.acceptInvitation(other, token), 'other_account', 403);

  // Ya verificado, se une como dueño
  const verified = { ...beto, emailVerified: true };
  assert.equal((await groups.lookupInvitation(token, verified)).unverified, false);
  assert.deepEqual(await groups.acceptInvitation(verified, token), { groupId, group: 'Placas de Ana', role: 'owner', already: false });
  assert.deepEqual(linker.owners('p1'), [ana.sub, beto.sub].sort());
});

test('sin emails verificados, que la cuenta no lo tenga verificado no cambia nada', async () => {
  const groups = service();
  const groupId = await anaWithBoard(groups);
  assert.deepEqual([...(await groups.listInvitations(ana, groupId)).roles], ['member']);
  const { token } = await groups.invite(ana, groupId, beto.email, 'member');
  const unverified = { ...beto, emailVerified: false };
  assert.equal((await groups.lookupInvitation(token, unverified)).unverified, false);
  assert.equal((await groups.acceptInvitation(unverified, token)).already, false);
});

test('como dueña no se invita: se entra como miembro y se pasa a dueña después', async () => {
  const groups = service();
  const groupId = await anaWithBoard(groups);
  await fails(groups.invite(ana, groupId, beto.email, 'owner'), 'owner_by_invitation', 400);
  assert.equal(await count('SELECT count(*)::int AS n FROM invitations'), 0);
  const { token } = await groups.invite(ana, groupId, beto.email, 'member');
  assert.equal((await groups.acceptInvitation(beto, token)).role, 'member');
  await groups.setMemberRole(ana, groupId, beto.sub, 'owner');
  await groups.invite(beto, groupId, caro.email, 'member');
});

test('invitar es cosa de dueños, y de afuera el grupo no existe', async () => {
  const groups = service();
  const groupId = await anaWithBoard(groups);
  const { token, invitation } = await groups.invite(ana, groupId, beto.email, 'member');
  await groups.acceptInvitation(beto, token);
  await fails(groups.invite(beto, groupId, caro.email, 'member'), 'owners_only', 403);
  await fails(groups.listInvitations(beto, groupId), 'owners_only', 403);
  await fails(groups.resendInvitation(beto, groupId, invitation.id), 'owners_only', 403);
  await fails(groups.revokeInvitation(beto, groupId, invitation.id), 'owners_only', 403);
  await fails(groups.invite(caro, groupId, 'otra@ejemplo.test', 'member'), 'not_found', 404);
  await fails(groups.listInvitations(caro, groupId), 'not_found', 404);
  await fails(groups.revokeInvitation(caro, groupId, invitation.id), 'not_found', 404);
});

test('un grupo sin placas no invita', async () => {
  const groups = service();
  const group = await groups.createGroup(ana, 'Vacío');
  await fails(groups.invite(ana, group.id, beto.email, 'member'), 'no_boards', 409);
});

test('invitar a quien ya está en el grupo avisa que ya está, y a sí misma también', async () => {
  const groups = service();
  const groupId = await anaWithBoard(groups);
  await fails(groups.invite(ana, groupId, 'ANA@ejemplo.test', 'member'), 'already_member', 409);
  const { token } = await groups.invite(ana, groupId, beto.email, 'member');
  await groups.acceptInvitation(beto, token);
  await fails(groups.invite(ana, groupId, beto.email, 'member'), 'already_member', 409);
});

test('invitar dos veces al mismo email reemplaza la invitación: sirve sólo el link nuevo', async () => {
  const groups = service();
  const groupId = await anaWithBoard(groups);
  const first = await groups.invite(ana, groupId, beto.email, 'member');
  const second = await groups.invite(ana, groupId, ` ${beto.email.toUpperCase()} `, 'member');
  assert.notEqual(first.token, second.token);
  const { invitations } = await groups.listInvitations(ana, groupId);
  assert.deepEqual(invitations.map((i) => i.id), [second.invitation.id]);
  assert.deepEqual(await groups.lookupInvitation(first.token, null), { state: 'gone' });
  await fails(groups.acceptInvitation(beto, first.token), 'invitation_gone', 404);
  assert.equal((await groups.acceptInvitation(beto, second.token)).already, false);
});

test('la invitación 11 en una hora no sale, aunque sean de grupos distintos', async () => {
  const groups = service();
  const groupId = await anaWithBoard(groups);
  const other = await groups.createGroup(ana, 'Otro');
  await groups.linkBoard(ana, 'p2', other.id);
  for (let i = 0; i < LIMITS.invitationsPerHour; i += 1) {
    await groups.invite(ana, i % 2 ? groupId : other.id, `persona${i}@ejemplo.test`, 'member');
  }
  await fails(groups.invite(ana, groupId, 'una-mas@ejemplo.test', 'member'), 'too_many_invitations', 429);
  // Reenviar también cuenta
  const { invitations } = await groups.listInvitations(ana, groupId);
  await fails(groups.resendInvitation(ana, groupId, invitations[0].id), 'too_many_invitations', 429);
  assert.equal((await groups.listInvitations(ana, groupId)).invitations[0].id, invitations[0].id);
  // Pasada la hora, vuelve a poder
  await forgetLastHour();
  await groups.invite(ana, groupId, 'una-mas@ejemplo.test', 'member');
});

test('eliminar el grupo no devuelve las invitaciones de la hora', async () => {
  const groups = service();
  const groupId = await anaWithBoard(groups);
  // Un grupo de paso: mete la placa, invita, la saca y lo elimina
  const temporary = await groups.createGroup(ana, 'De paso');
  await groups.moveBoard(ana, 'p1', temporary.id);
  for (let i = 0; i < LIMITS.invitationsPerHour; i += 1) await groups.invite(ana, temporary.id, `persona${i}@ejemplo.test`, 'member');
  await groups.moveBoard(ana, 'p1', groupId);
  await groups.deleteGroup(ana, temporary.id);
  assert.equal(await count('SELECT count(*)::int AS n FROM invitations'), 0);
  await fails(groups.invite(ana, groupId, 'una-mas@ejemplo.test', 'member'), 'too_many_invitations', 429);
  // Anularlas tampoco
  await forgetLastHour();
  for (let i = 0; i < LIMITS.invitationsPerHour; i += 1) {
    const { invitation } = await groups.invite(ana, groupId, `otra${i}@ejemplo.test`, 'member');
    await groups.revokeInvitation(ana, groupId, invitation.id);
  }
  await fails(groups.invite(ana, groupId, 'una-mas@ejemplo.test', 'member'), 'too_many_invitations', 429);
});

test('de un grupo salen hasta 30 por hora, entre todos sus dueños', async () => {
  const groups = service();
  const groupId = await anaWithBoard(groups);
  const owners = [ana, beto, caro, person('u-dora', 'Dora')];
  for (const owner of owners.slice(1)) await joinAsOwner(groups, groupId, owner);
  await forgetLastHour();
  // Cada una usa su tope invitando siempre al mismo email (la anterior queda reemplazada)
  const perOwner = LIMITS.groupInvitationsPerHour / 3;
  assert.equal(perOwner, LIMITS.invitationsPerHour);
  for (const owner of owners.slice(0, 3)) {
    for (let i = 0; i < perOwner; i += 1) await groups.invite(owner, groupId, 'la-misma@ejemplo.test', 'member');
  }
  // A la cuarta dueña, que no mandó ninguna, el grupo ya no le deja
  const refused = await groups.invite(owners[3], groupId, 'una-mas@ejemplo.test', 'member').catch((err) => err);
  assert.equal(refused.code, 'too_many_invitations');
  assert.match(refused.message, /De un grupo salen hasta 30/);
  // En otro grupo suyo, sí
  const hers = await groups.createGroup(owners[3], 'El suyo');
  await groups.linkBoard(owners[3], 'p2', hers.id);
  await groups.invite(owners[3], hers.id, 'una-mas@ejemplo.test', 'member');
});

test('once a la vez: salen diez', async () => {
  const groups = service();
  const groupId = await anaWithBoard(groups);
  const results = await Promise.allSettled(
    Array.from({ length: LIMITS.invitationsPerHour + 1 }, (_, i) => groups.invite(ana, groupId, `persona${i}@ejemplo.test`, 'member')),
  );
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, LIMITS.invitationsPerHour);
  assert.equal(results.find((r) => r.status === 'rejected').reason.code, 'too_many_invitations');
});

test('un grupo tiene hasta 20 invitaciones en pie; las vencidas no cuentan', async () => {
  const groups = service();
  const groupId = await anaWithBoard(groups);
  const invite = async (i) => {
    const issued = await groups.invite(ana, groupId, `persona${i}@ejemplo.test`, 'member');
    await forgetLastHour();
    return issued;
  };
  for (let i = 0; i < LIMITS.pendingInvitations; i += 1) await invite(i);
  await fails(groups.invite(ana, groupId, 'una-mas@ejemplo.test', 'member'), 'too_many_pending', 409);
  // Invitar de nuevo a alguien que ya tiene una en pie no suma: la reemplaza
  await invite(3);
  await db.query("UPDATE invitations SET expires_at = now() - interval '1 minute' WHERE email = 'persona0@ejemplo.test'");
  await invite('nueva');
  assert.equal((await groups.listInvitations(ana, groupId)).invitations.length, LIMITS.pendingInvitations + 1);
});

// ── Abrir el link ───────────────────────────────────────────────────────────

test('abrir el link muestra la invitación y no acepta nada', async () => {
  const groups = service();
  const groupId = await anaWithBoard(groups);
  await groups.renameGroup(ana, groupId, 'Indoor');
  const { token, invitation } = await groups.invite(ana, groupId, beto.email, 'member');
  const expected = {
    state: 'pending', group: 'Indoor', role: 'member', invitedBy: 'Ana Prueba', email: beto.email,
    expiresAt: invitation.expiresAt, yours: null, member: false, unverified: false,
  };
  assert.deepEqual(await groups.lookupInvitation(token, null), expected);
  assert.deepEqual(await groups.lookupInvitation(token, beto), { ...expected, yours: true });
  assert.deepEqual(await groups.lookupInvitation(token, caro), { ...expected, yours: false });
  assert.deepEqual(await groups.lookupInvitation(token, ana), { ...expected, yours: false, member: true });
  assert.equal((await groups.listMembers(ana, groupId)).length, 1);
  assert.equal((await rows('SELECT status FROM invitations'))[0].status, 'pending');
});

test('un link inventado, mal formado o de una invitación anulada no dice nada', async () => {
  const groups = service();
  const groupId = await anaWithBoard(groups);
  const { token, invitation } = await groups.invite(ana, groupId, beto.email, 'member');
  for (const bad of [undefined, null, '', 'x', token.slice(1), `${token}a`, token.replace(/.$/, '!'), { token }, 'A'.repeat(43)]) {
    assert.deepEqual(await groups.lookupInvitation(bad, beto), { state: 'gone' });
    await fails(groups.acceptInvitation(beto, bad), 'invitation_gone', 404);
  }
  await groups.revokeInvitation(ana, groupId, invitation.id);
  assert.deepEqual(await groups.lookupInvitation(token, beto), { state: 'gone' });
  await fails(groups.acceptInvitation(beto, token), 'invitation_gone', 404);
  await fails(groups.revokeInvitation(ana, groupId, invitation.id), 'no_invitation', 404);
  assert.deepEqual((await groups.listInvitations(ana, groupId)).invitations, []);
  assert.equal((await groups.listMembers(ana, groupId)).length, 1);
});

test('vencida: lo dice, con la fecha y quién invitó, y no deja unirse', async () => {
  const groups = service();
  const groupId = await anaWithBoard(groups);
  const { token, invitation } = await groups.invite(ana, groupId, beto.email, 'member');
  await db.query("UPDATE invitations SET expires_at = now() - interval '1 second'");
  const seen = await groups.lookupInvitation(token, beto);
  assert.equal(seen.state, 'expired');
  assert.equal(seen.invitedBy, 'Ana Prueba');
  assert.ok(new Date(seen.expiredAt) < new Date());
  await fails(groups.acceptInvitation(beto, token), 'invitation_expired', 410);
  assert.equal((await groups.listMembers(ana, groupId)).length, 1);
  // La dueña la sigue viendo, marcada, y la puede mandar de nuevo
  const { invitations } = await groups.listInvitations(ana, groupId);
  assert.deepEqual(invitations.map((i) => [i.id, i.expired]), [[invitation.id, true]]);
  const again = await groups.resendInvitation(ana, groupId, invitation.id);
  assert.equal(again.invitation.expired, false);
  assert.equal((await groups.acceptInvitation(beto, again.token)).already, false);
});

test('reenviar da un link nuevo y deja sin efecto el anterior', async () => {
  const groups = service();
  const groupId = await anaWithBoard(groups);
  const first = await groups.invite(ana, groupId, beto.email, 'member');
  const second = await groups.resendInvitation(ana, groupId, first.invitation.id.toUpperCase());
  assert.notEqual(second.token, first.token);
  assert.equal(second.invitation.email, beto.email);
  assert.equal(second.invitation.role, 'member');
  await fails(groups.acceptInvitation(beto, first.token), 'invitation_gone', 404);
  // La anterior ya no está pendiente: no se reenvía ni se anula
  await fails(groups.resendInvitation(ana, groupId, first.invitation.id), 'no_invitation', 404);
  await fails(groups.resendInvitation(ana, groupId, 'no-es-un-id'), 'no_invitation', 404);
  await groups.acceptInvitation(beto, second.token);
  await fails(groups.resendInvitation(ana, groupId, second.invitation.id), 'no_invitation', 404);
});

test('una invitación de otro grupo no se toca desde el propio', async () => {
  const groups = service();
  const groupId = await anaWithBoard(groups);
  const { groupId: betos } = await groups.linkBoard(beto, 'p2');
  const { invitation, token } = await groups.invite(ana, groupId, caro.email, 'member');
  await fails(groups.revokeInvitation(beto, betos, invitation.id), 'no_invitation', 404);
  await fails(groups.resendInvitation(beto, betos, invitation.id), 'no_invitation', 404);
  assert.equal((await groups.lookupInvitation(token, null)).state, 'pending');
});

// ── Unirse ──────────────────────────────────────────────────────────────────

test('quien acepta queda en el grupo, ve sus placas y OpenRemote se las da', async () => {
  const groups = service();
  const groupId = await anaWithBoard(groups);
  await groups.linkBoard(ana, 'p2');
  const { token } = await groups.invite(ana, groupId, beto.email, 'member');
  const joined = await groups.acceptInvitation({ ...beto, email: 'BETO@ejemplo.test' }, token);
  assert.deepEqual(joined, { groupId, group: 'Placas de Ana', role: 'member', already: false });
  assert.deepEqual(linker.all(), ['u-ana p1', 'u-ana p2', 'u-beto p1', 'u-beto p2']);
  const member = (await rows("SELECT invited_by, role, name, email FROM group_members WHERE user_id = 'u-beto'"))[0];
  assert.deepEqual(member, { invited_by: 'u-ana', role: 'member', name: 'Beto Prueba', email: 'BETO@ejemplo.test' });
  assert.deepEqual(await groups.listGroups(beto), [{ id: groupId, name: 'Placas de Ana', role: 'member', members: 2, boards: ['p1', 'p2'] }]);
  const [invitation] = await rows('SELECT status, accepted_by, accepted_at FROM invitations');
  assert.equal(invitation.status, 'accepted');
  assert.equal(invitation.accepted_by, 'u-beto');
  assert.ok(invitation.accepted_at);
  assert.deepEqual((await groups.listInvitations(ana, groupId)).invitations, []);
  // Como miembro maneja las placas, pero no las desvincula ni cambia el grupo
  await fails(groups.unlinkBoard(beto, 'p1'), 'owners_only', 403);
  await fails(groups.renameGroup(beto, groupId, 'Mío'), 'owners_only', 403);
});

test('quien acepta entra con el rol que dice la invitación', async () => {
  const groups = service();
  const groupId = await anaWithBoard(groups);
  const { token } = await groups.invite(ana, groupId, beto.email, 'member');
  // Hoy sólo se emiten de miembro; el rol sale de la invitación, no de quien acepta
  await db.query("UPDATE invitations SET role = 'owner'");
  assert.equal((await groups.acceptInvitation(beto, token)).role, 'owner');
  await groups.invite(beto, groupId, caro.email, 'member');
});

test('el link no sirve dos veces', async () => {
  const groups = service();
  const groupId = await anaWithBoard(groups);
  const { token } = await groups.invite(ana, groupId, beto.email, 'member');
  await groups.acceptInvitation(beto, token);
  // A la misma persona le dice que ya está; a cualquier otra, que ya se usó
  assert.deepEqual(await groups.acceptInvitation(beto, token), { groupId, group: 'Placas de Ana', role: 'member', already: true });
  assert.deepEqual(await groups.lookupInvitation(token, beto), { state: 'accepted', yours: true, group: 'Placas de Ana' });
  assert.deepEqual(await groups.lookupInvitation(token, caro), { state: 'accepted', yours: false });
  assert.deepEqual(await groups.lookupInvitation(token, null), { state: 'accepted', yours: false });
  await fails(groups.acceptInvitation(caro, token), 'invitation_used', 409);
  await fails(groups.acceptInvitation({ ...caro, email: beto.email }, token), 'invitation_used', 409);
  // Ni a quien la usó, si después la quitaron del grupo
  await groups.removeMember(ana, groupId, beto.sub);
  await fails(groups.acceptInvitation(beto, token), 'invitation_used', 409);
  assert.deepEqual(await groups.lookupInvitation(token, beto), { state: 'accepted', yours: false });
  assert.deepEqual(linker.all(), ['u-ana p1']);
});

test('con una cuenta de otro email no se une', async () => {
  const groups = service();
  const groupId = await anaWithBoard(groups);
  const { token } = await groups.invite(ana, groupId, beto.email, 'member');
  await fails(groups.acceptInvitation(caro, token), 'other_account', 403);
  await fails(groups.acceptInvitation({ ...caro, email: '' }, token), 'other_account', 403);
  await fails(groups.acceptInvitation({ ...caro, email: `${beto.email}.ar` }, token), 'other_account', 403);
  await fails(groups.acceptInvitation({ ...caro, email: `x${beto.email}` }, token), 'other_account', 403);
  // Un email que se ve igual pero para Keycloak es otra cuenta: con un espacio
  // raro adelante o atrás, o con una letra de otro alfabeto
  const lookalikes = [`\u00a0${beto.email}`, `${beto.email}\u00a0`, `\ufeff${beto.email}`, ` ${beto.email}`, `${beto.email}\n`, beto.email.replace('b', '\u0432'), '\u212Aeto@ejemplo.test'];
  for (const email of lookalikes) {
    await fails(groups.acceptInvitation({ ...caro, email }, token), 'other_account', 403);
    assert.equal((await groups.lookupInvitation(token, { ...caro, email })).yours, false, JSON.stringify(email));
  }
  assert.equal((await groups.listMembers(ana, groupId)).length, 1);
  assert.deepEqual(await groups.listGroups(caro), []);
  assert.deepEqual(linker.all(), ['u-ana p1']);
  // Sigue sirviendo para quien corresponde
  assert.equal((await groups.acceptInvitation(beto, token)).already, false);
});

test('dos intentos a la vez dejan una sola persona unida', async () => {
  const groups = service();
  const groupId = await anaWithBoard(groups);
  const { token } = await groups.invite(ana, groupId, beto.email, 'member');
  // Dos cuentas con el mismo email no existen en Keycloak; acá sirve para ver
  // que la invitación se usa una vez aunque lleguen juntas
  const twin = { ...beto, sub: 'u-beto-2' };
  const results = await Promise.allSettled([groups.acceptInvitation(beto, token), groups.acceptInvitation(twin, token)]);
  assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(results.find((r) => r.status === 'rejected').reason.code, 'invitation_used');
  assert.equal((await groups.listMembers(ana, groupId)).length, 2);

  // Y la misma cuenta dos veces a la vez (dos toques al botón): una fila, sin error
  const again = await groups.invite(ana, groupId, caro.email, 'member');
  const both = await Promise.all([groups.acceptInvitation(caro, again.token), groups.acceptInvitation(caro, again.token)]);
  assert.deepEqual(both.map((r) => r.already).sort(), [false, true]);
  assert.equal(await count("SELECT count(*)::int AS n FROM group_members WHERE user_id = 'u-caro'"), 1);
});

test('con OpenRemote caído al aceptar, la persona queda en el grupo y ve las placas cuando vuelve', async () => {
  const groups = service();
  const groupId = await anaWithBoard(groups);
  const { token } = await groups.invite(ana, groupId, beto.email, 'member');
  linker.state.down = true;
  assert.equal((await groups.acceptInvitation(beto, token)).already, false);
  assert.equal((await groups.listGroups(beto))[0].id, groupId);
  assert.deepEqual(linker.owners('p1'), ['u-ana']);
  linker.state.down = false;
  assert.equal(await groups.reconcilePending(), 1);
  assert.deepEqual(linker.owners('p1'), ['u-ana', 'u-beto']);
});

test('quien ya estaba en el grupo y abre una invitación suya no cambia de rol', async () => {
  const groups = service();
  const groupId = await anaWithBoard(groups);
  const first = await groups.invite(ana, groupId, beto.email, 'member');
  // Cambió el email de su cuenta: la invitación nueva va a ese
  await groups.acceptInvitation(beto, first.token);
  const moved = { ...beto, email: 'beto.nuevo@ejemplo.test' };
  await groups.setMemberRole(ana, groupId, beto.sub, 'owner');
  const second = await groups.invite(ana, groupId, moved.email, 'member');
  assert.deepEqual(await groups.acceptInvitation(moved, second.token), { groupId, group: 'Placas de Ana', role: 'owner', already: true });
  assert.equal((await groups.listMembers(ana, groupId)).find((m) => m.userId === 'u-beto').role, 'owner');
  assert.equal((await rows('SELECT status FROM invitations WHERE id = $1', [second.invitation.id]))[0].status, 'accepted');
});

test('un grupo lleno no suma a nadie más', async () => {
  const groups = service();
  const groupId = await anaWithBoard(groups);
  const { token } = await groups.invite(ana, groupId, beto.email, 'member');
  await db.query(
    `INSERT INTO group_members (group_id, user_id, role) SELECT $1, 'relleno-' || n, 'member' FROM generate_series(1, $2) n`,
    [groupId, LIMITS.members - 1],
  );
  await fails(groups.acceptInvitation(beto, token), 'group_full', 409);
  await fails(groups.invite(ana, groupId, caro.email, 'member'), 'group_full', 409);
  await db.query("DELETE FROM group_members WHERE user_id = 'relleno-1'");
  assert.equal((await groups.acceptInvitation(beto, token)).already, false);
});

// ── Lo que le pasa a una invitación cuando cambia el grupo ──────────────────

test('si quien invitó deja de ser dueña o se va, sus invitaciones dejan de servir', async () => {
  const groups = service();
  const groupId = await anaWithBoard(groups);
  await joinAsOwner(groups, groupId, beto);
  const fromBeto = await groups.invite(beto, groupId, caro.email, 'member');
  const fromAna = await groups.invite(ana, groupId, 'dora@ejemplo.test', 'member');

  await groups.setMemberRole(ana, groupId, beto.sub, 'member');
  assert.deepEqual(await groups.lookupInvitation(fromBeto.token, caro), { state: 'gone' });
  await fails(groups.acceptInvitation(caro, fromBeto.token), 'invitation_gone', 404);
  assert.equal((await groups.lookupInvitation(fromAna.token, null)).state, 'pending');

  // Sale Ana (queda Beto, otra vez dueño): lo que ella mandó cae
  await groups.setMemberRole(ana, groupId, beto.sub, 'owner');
  await groups.removeMember(ana, groupId, ana.sub);
  assert.deepEqual(await groups.lookupInvitation(fromAna.token, null), { state: 'gone' });
  assert.deepEqual((await groups.listInvitations(beto, groupId)).invitations, []);
});

test('aunque la invitación siga pendiente en la base, no vale si quien invitó ya no es dueña', async () => {
  const groups = service();
  const groupId = await anaWithBoard(groups);
  await joinAsOwner(groups, groupId, beto);
  const { token } = await groups.invite(beto, groupId, caro.email, 'member');
  // Como si el rol hubiera cambiado por fuera del servicio
  await db.query("UPDATE group_members SET role = 'member' WHERE user_id = 'u-beto'");
  assert.deepEqual(await groups.lookupInvitation(token, caro), { state: 'gone' });
  await fails(groups.acceptInvitation(caro, token), 'invitation_gone', 404);
  assert.deepEqual(await groups.listGroups(caro), []);
});

test('al eliminar el grupo, sus invitaciones desaparecen', async () => {
  const groups = service();
  const groupId = await anaWithBoard(groups);
  const { token } = await groups.invite(ana, groupId, beto.email, 'member');
  await groups.unlinkBoard(ana, 'p1');
  await groups.deleteGroup(ana, groupId);
  assert.deepEqual(await groups.lookupInvitation(token, beto), { state: 'gone' });
  await fails(groups.acceptInvitation(beto, token), 'invitation_gone', 404);
  assert.equal(await count('SELECT count(*)::int AS n FROM invitations'), 0);
});

test('quien fue quitada y vuelve con otra invitación recupera las placas', async () => {
  const groups = service();
  const groupId = await anaWithBoard(groups);
  const first = await groups.invite(ana, groupId, beto.email, 'member');
  await groups.acceptInvitation(beto, first.token);
  // Se la quita con OpenRemote caído: el corte queda anotado
  linker.state.down = true;
  await groups.removeMember(ana, groupId, beto.sub);
  assert.equal(await count('SELECT count(*)::int AS n FROM revoked_links'), 1);
  const second = await groups.invite(ana, groupId, beto.email, 'member');
  await groups.acceptInvitation(beto, second.token);
  linker.state.down = false;
  await groups.reconcilePending();
  assert.deepEqual(linker.owners('p1'), ['u-ana', 'u-beto']);
  assert.equal(await count('SELECT count(*)::int AS n FROM revoked_links'), 0);
});

// ── Correo ──────────────────────────────────────────────────────────────────

test('con correo configurado la invitación se manda, con el link y a quién responder', async () => {
  const mail = { sendInvitation: async (message) => { sent.push(message); } };
  const groups = service({ mail });
  const groupId = await anaWithBoard(groups);
  const issued = await groups.invite(ana, groupId, beto.email, 'member');
  assert.equal(issued.mail, 'sent');
  assert.equal(sent.length, 1);
  assert.deepEqual({ ...sent[0], expiresAt: sent[0].expiresAt.toISOString() }, {
    to: beto.email, token: issued.token, group: 'Placas de Ana', role: 'member', invitedBy: 'Ana Prueba',
    replyTo: ana.email, expiresAt: issued.invitation.expiresAt,
  });
  assert.equal((await groups.listInvitations(ana, groupId)).mail, true);
  const again = await groups.resendInvitation(ana, groupId, issued.invitation.id);
  assert.equal(sent.length, 2);
  assert.equal(sent[1].token, again.token);
  // Lo que no llega a ser invitación no manda nada
  await fails(groups.invite(ana, groupId, ana.email, 'member'), 'already_member');
  assert.equal(sent.length, 2);
});

test('si el correo falla, la invitación queda y el link se puede copiar', async () => {
  const mail = { sendInvitation: async () => { throw new Error('el servidor de correo no responde'); } };
  const groups = service({ mail });
  const groupId = await anaWithBoard(groups);
  const issued = await groups.invite(ana, groupId, beto.email, 'member');
  assert.equal(issued.mail, 'failed');
  assert.ok(logs.some((line) => line.includes('no se pudo mandar el correo')));
  assert.equal(logs.some((line) => line.includes(issued.token)), false);
  assert.equal((await groups.acceptInvitation(beto, issued.token)).already, false);
});

// ── Limpieza ────────────────────────────────────────────────────────────────

test('las invitaciones viejas se borran solas; las que todavía sirven, no', async () => {
  const groups = service();
  const groupId = await anaWithBoard(groups);
  const live = await groups.invite(ana, groupId, 'viva@ejemplo.test', 'member');
  const revoked = await groups.invite(ana, groupId, 'anulada@ejemplo.test', 'member');
  await groups.revokeInvitation(ana, groupId, revoked.invitation.id);
  const oldRevoked = await groups.invite(ana, groupId, 'anulada-vieja@ejemplo.test', 'member');
  await groups.revokeInvitation(ana, groupId, oldRevoked.invitation.id);
  await db.query("UPDATE invitations SET revoked_at = now() - interval '8 days' WHERE id = $1", [oldRevoked.invitation.id]);
  const expired = await groups.invite(ana, groupId, 'vencida@ejemplo.test', 'member');
  await db.query("UPDATE invitations SET expires_at = now() - interval '10 days' WHERE id = $1", [expired.invitation.id]);
  const ancient = await groups.invite(ana, groupId, 'antigua@ejemplo.test', 'member');
  await db.query("UPDATE invitations SET expires_at = now() - interval '61 days' WHERE id = $1", [ancient.invitation.id]);

  // Y del registro de emitidas, lo de más de un día
  await db.query("UPDATE invitation_log SET created_at = now() - interval '25 hours' WHERE id IN (SELECT id FROM invitation_log ORDER BY id LIMIT 2)");

  assert.equal(await groups.purgeInvitations(), 2);
  assert.equal(await count('SELECT count(*)::int AS n FROM invitation_log'), 3);
  const left = (await rows('SELECT id FROM invitations ORDER BY created_at')).map((r) => r.id);
  assert.deepEqual(left, [live.invitation.id, revoked.invitation.id, expired.invitation.id]);
  // La vencida hace poco se sigue viendo en el grupo; la de hace mucho ya no estaba
  assert.deepEqual((await groups.listInvitations(ana, groupId)).invitations.map((i) => i.email).sort(), ['vencida@ejemplo.test', 'viva@ejemplo.test']);
});
