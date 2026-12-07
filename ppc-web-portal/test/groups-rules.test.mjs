// Reglas de los grupos y comparación de vínculos.  npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LIMITS, can, canChangeRole, canLeave, cleanName, defaultGroupName, displayName, isRole, isUuid,
} from '../src/lib/server/groups/rules.ts';
import { diffBoard, groupLinks, isRejection, mergeDiffs, parseSyncMode, removable } from '../src/lib/server/groups/sync.ts';
import { clientAddress, startAttempt } from '../src/lib/server/rateLimit.ts';

test('sólo el dueño administra; el miembro ve y maneja', () => {
  for (const action of ['seeEmails', 'invite', 'manageMembers', 'manageBoards', 'manageGroup']) {
    assert.equal(can('owner', action), true, action);
    assert.equal(can('member', action), false, action);
  }
  assert.ok(isRole('owner') && isRole('member'));
  assert.ok(!isRole('viewer') && !isRole(undefined) && !isRole('OWNER'));
});

test('el último dueño no se va ni se baja el rol', () => {
  assert.equal(canLeave('owner', 1), false);
  assert.equal(canLeave('owner', 2), true);
  assert.equal(canLeave('member', 1), true);
  assert.equal(canChangeRole('owner', 'member', 1), false);
  assert.equal(canChangeRole('owner', 'member', 2), true);
  assert.equal(canChangeRole('owner', 'owner', 1), true);      // no cambia nada
  assert.equal(canChangeRole('member', 'owner', 1), true);
  assert.equal(canChangeRole('member', 'member', 1), true);
});

test('los nombres se guardan limpios', () => {
  assert.equal(cleanName('  Indoor   del\tfondo \n'), 'Indoor del fondo');
  assert.equal(cleanName('Carpa 2 (floración)'), 'Carpa 2 (floración)');
  assert.equal(cleanName('a\u0000b​c'), 'a b c');            // sin caracteres invisibles
  assert.equal(cleanName(''), null);
  assert.equal(cleanName('   '), null);
  assert.equal(cleanName(42), null);
  assert.equal(cleanName(undefined), null);
  assert.equal(cleanName('x'.repeat(LIMITS.nameLength)), 'x'.repeat(LIMITS.nameLength));
  assert.equal(cleanName('x'.repeat(LIMITS.nameLength + 1)), null);
  assert.equal(cleanName('ñ'.repeat(LIMITS.nameLength)), 'ñ'.repeat(LIMITS.nameLength));
});

test('un nombre no puede ser un link ni una etiqueta (van en el correo)', () => {
  for (const bad of ['Entrá a http://malo.example', 'https://malo.example', 'www.malo.example gratis', '<b>Grupo</b>', 'a <script>', 'ftp://x']) {
    assert.equal(cleanName(bad), null, bad);
  }
  // Un dominio suelto también: los programas de correo lo vuelven link
  for (const bad of ['malo.example/ingreso', 'Entrá a malo.example', 'premio en sitio.com.ar']) assert.equal(cleanName(bad), null, bad);
  // Un punto que no arma un dominio no molesta
  for (const fine of ['Sra. Ana', 'J.R.R. Tolkien', 'Carpa 2.5 m', 'Indoor nro. 3', 'Listo.']) assert.equal(cleanName(fine), fine, fine);
});

test('nombre del grupo que se crea solo', () => {
  assert.equal(defaultGroupName('Ana'), 'Placas de Ana');
  assert.equal(defaultGroupName(''), 'Mis placas');
  assert.equal(defaultGroupName('http://x'), 'Mis placas');
  assert.ok(defaultGroupName('N'.repeat(40)).length <= LIMITS.nameLength);
});

test('nombre de la persona: el de pila, nunca el email entero', () => {
  assert.equal(displayName({ givenName: 'Ana', name: 'Ana Pérez', email: 'ana@ejemplo.test' }), 'Ana');
  assert.equal(displayName({ givenName: '', name: 'Ana Pérez', email: 'ana@ejemplo.test' }), 'Ana Pérez');
  assert.equal(displayName({ email: 'ana.perez@ejemplo.test' }), 'ana perez');
  assert.equal(displayName({ givenName: 'malo.example/ingreso', name: '', email: 'ana_perez@ejemplo.test' }), 'ana perez');
  assert.equal(displayName({}), '');
});

test('identificadores de grupo', () => {
  assert.ok(isUuid('3f2b8c1e-5d47-4a6b-9c0d-1e2f3a4b5c6d'));
  for (const bad of ['', 'x', '3f2b8c1e5d474a6b9c0d1e2f3a4b5c6d', "3f2b8c1e-5d47-4a6b-9c0d-1e2f3a4b5c6d'; --", null, 7]) assert.ok(!isUuid(bad), String(bad));
});

test('vínculos de una placa: lo que falta y lo que sobra', () => {
  assert.deepEqual(diffBoard('p1', ['ana', 'beto'], ['ana', 'beto']), { missing: [], extra: [] });
  assert.deepEqual(diffBoard('p1', ['ana', 'beto'], ['ana']), { missing: [{ userId: 'beto', assetId: 'p1' }], extra: [] });
  assert.deepEqual(diffBoard('p1', ['ana'], ['ana', 'caro']), { missing: [], extra: [{ userId: 'caro', assetId: 'p1' }] });
  assert.deepEqual(diffBoard('p1', [], ['ana']), { missing: [], extra: [{ userId: 'ana', assetId: 'p1' }] });
  const all = mergeDiffs([diffBoard('p1', ['ana'], []), diffBoard('p2', [], ['beto'])]);
  assert.deepEqual(all, { missing: [{ userId: 'ana', assetId: 'p1' }], extra: [{ userId: 'beto', assetId: 'p2' }] });
});

test('en modo report no se borra nada, salvo a quien se sacó a propósito', () => {
  const extra = [{ userId: 'caro', assetId: 'p1' }, { userId: 'dani', assetId: 'p1' }];
  assert.deepEqual(removable(extra, 'apply'), extra);
  assert.deepEqual(removable(extra, 'report'), []);
  // Lo que se cortó es ese vínculo, no la cuenta entera ni la placa entera
  assert.deepEqual(removable(extra, 'report', [{ userId: 'dani', assetId: 'p1' }]), [extra[1]]);
  assert.deepEqual(removable(extra, 'report', [{ userId: 'dani', assetId: 'p2' }, { userId: 'eva', assetId: 'p1' }]), []);
  assert.equal(parseSyncMode('apply'), 'apply');
  for (const other of [undefined, '', 'report', 'APPLY', 'si']) assert.equal(parseSyncMode(other), 'report');
});

test('vínculos que ya existen: por cuenta, y las placas compartidas aparte', () => {
  const { byUser, shared } = groupLinks([
    { userId: 'ana', assetId: 'p1' }, { userId: 'ana', assetId: 'p2' }, { userId: 'beto', assetId: 'p3' },
    { userId: 'ana', assetId: 'p1' },
  ]);
  assert.deepEqual([...byUser], [['ana', ['p1', 'p2']], ['beto', ['p3']]]);
  assert.equal(shared.size, 0);
  assert.deepEqual([...groupLinks([{ userId: 'ana', assetId: 'p1' }, { userId: 'beto', assetId: 'p1' }]).shared], [['p1', ['ana', 'beto']]]);
});

test('un rechazo de OpenRemote no es lo mismo que no tener respuesta', () => {
  for (const status of [400, 403, 404, 409]) assert.equal(isRejection({ status }), true, String(status));
  for (const other of [{ status: 0 }, { status: 401 }, { status: 500 }, { status: 502 }, { status: 503 }, {}, null, new Error('fetch failed'), 'x']) {
    assert.equal(isRejection(other), false, JSON.stringify(other));
  }
});

test('códigos de vinculación: a los 5 intentos fallidos de una cuenta, corta', () => {
  const now = 1_000_000;
  for (let i = 0; i < 5; i += 1) assert.ok(startAttempt('cuenta-a', null, now + i), `intento ${i + 1}`);
  assert.equal(startAttempt('cuenta-a', null, now + 10), null);
  // Otra cuenta sigue pudiendo
  assert.ok(startAttempt('cuenta-b', null, now + 10));
  // Pasada la ventana, vuelve a poder
  assert.ok(startAttempt('cuenta-a', null, now + 10 * 60 * 1000 + 10));
});

test('una ráfaga de intentos a la vez no pasa entera: cuentan antes de saber el resultado', () => {
  const now = 2_000_000;
  // Diez pedidos que llegan juntos, antes de que termine ninguno
  const burst = Array.from({ length: 10 }, () => startAttempt('cuenta-rafaga', null, now));
  assert.equal(burst.filter(Boolean).length, 5);
});

test('un intento que salió bien no cuenta', () => {
  const now = 3_000_000;
  for (let i = 0; i < 20; i += 1) {
    const attempt = startAttempt('cuenta-ok', null, now + i);
    assert.ok(attempt, `intento ${i + 1}`);
    attempt.forgive();
    attempt.forgive();  // perdonar dos veces no descuenta dos
  }
  for (let i = 0; i < 5; i += 1) assert.ok(startAttempt('cuenta-ok', null, now + 100 + i));
  assert.equal(startAttempt('cuenta-ok', null, now + 200), null);
});

test('muchas cuentas desde la misma dirección también se cortan, y hay un tope entre todas', () => {
  const now = 4_000_000;
  let passed = 0;
  for (let i = 0; i < 40; i += 1) if (startAttempt(`cuenta-red-${i}`, '203.0.113.7', now + i)) passed += 1;
  assert.equal(passed, 30);
  // Desde otra dirección se puede
  assert.ok(startAttempt('cuenta-otra-red', '203.0.113.8', now + 50));
  // El tope total (300 en 10 minutos), con cuentas y direcciones siempre distintas
  const later = now + 60 * 60 * 1000;
  passed = 0;
  for (let i = 0; i < 320; i += 1) if (startAttempt(`cuenta-total-${i}`, `198.51.100.${i}`, later + i)) passed += 1;
  assert.equal(passed, 300);
});

test('la dirección de quien pide sale del túnel, o del proxy', () => {
  const request = (headers) => new Request('http://portal.test/', { headers });
  assert.equal(clientAddress(request({ 'cf-connecting-ip': '203.0.113.9', 'x-forwarded-for': '10.0.0.1' })), '203.0.113.9');
  assert.equal(clientAddress(request({ 'x-forwarded-for': '203.0.113.10, 10.0.0.1' })), '203.0.113.10');
  assert.equal(clientAddress(request({})), null);
});
