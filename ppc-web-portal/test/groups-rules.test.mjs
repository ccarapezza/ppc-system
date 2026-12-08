// Reglas de los grupos y comparación de vínculos.  npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LIMITS, can, canChangeRole, canLeave, cleanEmail, cleanName, defaultGroupName, displayName, invitableRoles, isRole, isUuid,
  sameEmail, typedEmail,
} from '../src/lib/server/groups/rules.ts';
import { diffBoard, groupLinks, isRejection, mergeDiffs, parseSyncMode, removable } from '../src/lib/server/groups/sync.ts';
import { hashToken, isToken, newToken } from '../src/lib/server/groups/tokens.ts';
import { allowRequest, clientAddress, networkOf, startAttempt } from '../src/lib/server/rateLimit.ts';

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
  // En IPv6 cuenta la red: quien cambia de dirección dentro de su /64 sigue siendo el mismo
  assert.equal(clientAddress(request({ 'cf-connecting-ip': '2001:db8:12:34:aaaa:bbbb:cccc:dddd' })), '2001:db8:12:34::/64');
});

test('en IPv6 la red son los primeros 64 bits, se escriba como se escriba', () => {
  const same = ['2001:db8:12:34::1', '2001:DB8:12:34:ffff:ffff:ffff:ffff', '2001:0db8:0012:0034:0:0:0:9', '2001:db8:12:34::'];
  for (const address of same) assert.equal(networkOf(address), '2001:db8:12:34::/64', address);
  assert.notEqual(networkOf('2001:db8:12:35::1'), networkOf('2001:db8:12:34::1'));
  assert.equal(networkOf('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(networkOf('::1'), '0:0:0:0::/64');
  // IPv4, también escrita como IPv6
  assert.equal(networkOf('203.0.113.9'), '203.0.113.9');
  assert.equal(networkOf('::ffff:203.0.113.9'), '203.0.113.9');
});

test('el email se guarda en minúsculas; lo que se escribe a mano, además, sin espacios alrededor', () => {
  assert.equal(cleanEmail('Ana.Perez+placas@Ejemplo.COM.ar'), 'ana.perez+placas@ejemplo.com.ar');
  assert.equal(cleanEmail("o'brien@ejemplo.test"), "o'brien@ejemplo.test");
  assert.equal(cleanEmail('a@b.co'), 'a@b.co');
  assert.equal(typedEmail('  Ana.Perez+placas@Ejemplo.COM.ar \n'), 'ana.perez+placas@ejemplo.com.ar');
  assert.equal(typedEmail('ana perez@ejemplo.test'), null);
  assert.equal(typedEmail(undefined), null);
});

test('un email con espacios alrededor no es el de la cuenta: para Keycloak es otra', () => {
  // Así llega en el token; recortarlo lo haría pasar por la dirección invitada
  const spaces = [' ', '\t', '\n', '\u00a0', '\u2007', '\u2028', '\ufeff', '\u3000'];
  for (const space of spaces) {
    for (const email of [`${space}beto@ejemplo.test`, `beto@ejemplo.test${space}`]) {
      assert.equal(cleanEmail(email), null, JSON.stringify(email));
      assert.equal(sameEmail(email, 'beto@ejemplo.test'), false, JSON.stringify(email));
      assert.equal(sameEmail('beto@ejemplo.test', email), false, JSON.stringify(email));
    }
  }
});

test('sin emails verificados se invita sólo como miembro; con ellos, también como dueño', () => {
  assert.deepEqual([...invitableRoles(false)], ['member']);
  assert.deepEqual([...invitableRoles(true)], ['member', 'owner']);
});

test('lo que no tiene forma de email no se invita', () => {
  const bad = [
    undefined, null, 7, {}, '', 'ana', 'ana@', '@ejemplo.test', 'ana@ejemplo', 'ana@@ejemplo.test', 'ana@ejemplo..test',
    'ana perez@ejemplo.test', 'ana@ejem plo.test', '.ana@ejemplo.test', 'ana.@ejemplo.test', 'an..a@ejemplo.test',
    'ana@-ejemplo.test', 'ana@ejemplo-.test', 'ana@ejemplo.t', 'ana@ejemplo.123',
    // Dos direcciones, o una con nombre: el correo las tomaría como varias
    'ana@ejemplo.test,beto@ejemplo.test', 'ana@ejemplo.test;beto@ejemplo.test', 'Ana <ana@ejemplo.test>', '"ana"@ejemplo.test',
    // Saltos de línea: no pueden llegar a los encabezados de un correo
    'ana@ejemplo.test\nBcc: otra@ejemplo.test', 'ana\r\n@ejemplo.test', 'ana@ejemplo\u2028.test',
    `${'a'.repeat(65)}@ejemplo.test`, `ana@${'a'.repeat(250)}.test`, 'ána@ejemplo.test', 'ana@ejémplo.test',
  ];
  for (const value of bad) assert.equal(cleanEmail(value), null, JSON.stringify(value));
});

test('dos emails son el mismo sin mirar mayúsculas, y nada más', () => {
  assert.equal(sameEmail('Ana@Ejemplo.test', 'ana@ejemplo.TEST'), true);
  assert.equal(sameEmail('ana@ejemplo.test', 'ana@ejemplo.test.ar'), false);
  assert.equal(sameEmail('ana@ejemplo.test', 'xana@ejemplo.test'), false);
  assert.equal(sameEmail('ana+a@ejemplo.test', 'ana@ejemplo.test'), false);
  // El signo kelvin (U+212A) en minúscula da una «k» común: no es la misma dirección
  assert.equal(cleanEmail('\u212Aarina@ejemplo.test'), null);
  assert.equal(sameEmail('\u212Aarina@ejemplo.test', 'karina@ejemplo.test'), false);
  assert.equal(sameEmail('karina@ejemplo.test', 'karına@ejemplo.test'), false);
  // Dos vacíos, o dos cosas que no son emails, no son «el mismo»
  assert.equal(sameEmail('', ''), false);
  assert.equal(sameEmail(undefined, undefined), false);
  assert.equal(sameEmail('ana', 'ana'), false);
});

test('el token de una invitación: 32 bytes al azar, y en la base va su hash', () => {
  const tokens = new Set(Array.from({ length: 200 }, newToken));
  assert.equal(tokens.size, 200);
  for (const token of tokens) {
    assert.equal(isToken(token), true, token);
    assert.equal(Buffer.from(token, 'base64url').length, 32);
  }
  const token = newToken();
  assert.match(hashToken(token), /^[0-9a-f]{64}$/);
  assert.equal(hashToken(token), hashToken(token));
  assert.notEqual(hashToken(token), hashToken(newToken()));
  // SHA-256 conocido
  assert.equal(hashToken('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  for (const bad of [undefined, null, 42, '', token.slice(1), `${token}A`, `${token.slice(0, 42)}/`, `${token.slice(0, 42)}=`, [token]]) {
    assert.equal(isToken(bad), false, JSON.stringify(bad));
  }
});

test('lo que no pide sesión tiene un tope por cuenta o por red, y nadie agota el de los demás', () => {
  const now = 9_000_000;
  for (let i = 0; i < 3; i += 1) assert.equal(allowRequest('prueba', '203.0.113.20', 3, now + i), true);
  assert.equal(allowRequest('prueba', '203.0.113.20', 3, now + 5), false);
  // Otras direcciones siguen pudiendo, por más que sean muchas
  for (let i = 0; i < 500; i += 1) assert.equal(allowRequest('prueba', `198.51.100.${i}`, 3, now + 6), true);
  assert.equal(allowRequest('prueba', '203.0.113.21', 3, now + 7), true);
  // Sin dirección no hay a quién contarle
  for (let i = 0; i < 10; i += 1) assert.equal(allowRequest('prueba', null, 3, now + 8), true);
  // Otro uso lleva su propia cuenta, y pasado el período se vuelve a poder
  assert.equal(allowRequest('otra-cosa', '203.0.113.20', 3, now + 9), true);
  assert.equal(allowRequest('prueba', '203.0.113.20', 3, now + 10 * 60 * 1000 + 10), true);
});
