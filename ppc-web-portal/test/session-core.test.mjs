// Reglas de la sesión (src/lib/session-core.ts). Correr con: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTO_REDIRECT_MAX, AUTO_REDIRECT_WINDOW_MS,
  allowAutoRedirect, backoffMs, classifyRenewError, invitationToken, sanitizeReturnTo, secondsLeft,
} from '../src/lib/session-core.ts';

// Los errores de oidc-client-ts, como llegan
const keycloak = (error) => Object.assign(new Error(error), { name: 'ErrorResponse', error });

test('sólo una respuesta de Keycloak que da por terminada la sesión cuenta como vencida', () => {
  assert.equal(classifyRenewError(keycloak('invalid_grant')), 'expired');
  assert.equal(classifyRenewError(keycloak('invalid_client')), 'expired');
  assert.equal(classifyRenewError(keycloak('login_required')), 'expired');
});

test('sin red, con timeout o con un error del servidor se reintenta', () => {
  assert.equal(classifyRenewError(new TypeError('Failed to fetch')), 'transient');
  assert.equal(classifyRenewError(Object.assign(new Error('timeout'), { name: 'ErrorTimeout' })), 'transient');
  assert.equal(classifyRenewError(keycloak('server_error')), 'transient');
  assert.equal(classifyRenewError(keycloak('temporarily_unavailable')), 'transient');
  assert.equal(classifyRenewError(new Error('Bad Gateway (502)')), 'transient');
  assert.equal(classifyRenewError(null), 'transient');
  assert.equal(classifyRenewError(undefined), 'transient');
  // Un error cualquiera que por casualidad tenga un campo "error"
  assert.equal(classifyRenewError({ name: 'Error', error: 'invalid_grant' }), 'transient');
});

test('la espera entre reintentos crece y tiene tope', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 50].map(backoffMs), [1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
  assert.equal(backoffMs(0), 1000);
});

test('vida que le queda al token', () => {
  assert.equal(secondsLeft(1000, 940_000), 60);
  assert.equal(secondsLeft(1000, 1_005_000), -5);
  assert.equal(secondsLeft(undefined, 0), Infinity);
});

test('sólo se vuelve a páginas propias del portal', () => {
  assert.equal(sanitizeReturnTo('/devices'), '/devices');
  assert.equal(sanitizeReturnTo('/devices?placa=588C81AAC678'), '/devices?placa=588C81AAC678');
  assert.equal(sanitizeReturnTo('/devices?placa=588C81AAC678&vista=historial'), '/devices?placa=588C81AAC678&vista=historial');
  for (const bad of [
    undefined, null, 42, '', '/', '/otra', 'devices', '//evil.example/devices', 'https://evil.example/devices',
    '/devices/../admin', '/devicesX', '/devices#x', '/devices?a=b#x', '/devices?x=\\evil', '/devices?a b',
    // La invitación va sola: ni con el token ni con nada pegado
    '/invitacion?x=1', '/invitacion#abc', '/invitacion/', '/invitacionX', '//evil.example/invitacion',
  ]) {
    assert.equal(sanitizeReturnTo(bad), null, String(bad));
  }
  assert.equal(sanitizeReturnTo('/invitacion'), '/invitacion');
});

test('el token de la invitación sale de lo que va después del #', () => {
  const token = 'q7Zb2mXw0p_Lk9-AaBbCcDdEeFfGgHhIiJjKkLlMmNn';
  assert.equal(token.length, 43);
  assert.equal(invitationToken(`#${token}`), token);
  assert.equal(invitationToken(token), token);
  for (const bad of [undefined, null, '', '#', `#${token}x`, `#${token.slice(1)}`, `#${token.slice(0, 42)}/`, `#${token}?a=1`, `#a=${token}`]) {
    assert.equal(invitationToken(bad), null, String(bad));
  }
});

test('tope de redirecciones automáticas al ingreso', () => {
  const t0 = 1_000_000_000;
  let { allowed, next } = allowAutoRedirect([], t0);
  assert.equal(allowed, true);
  assert.deepEqual(next, [t0]);

  ({ allowed, next } = allowAutoRedirect(next, t0 + 1000));
  assert.equal(allowed, true);
  assert.equal(next.length, AUTO_REDIRECT_MAX);

  // La tercera seguida se frena: queda el botón
  const third = allowAutoRedirect(next, t0 + 2000);
  assert.equal(third.allowed, false);
  assert.deepEqual(third.next, next);

  // Pasada la ventana se puede de nuevo
  const later = allowAutoRedirect(next, t0 + AUTO_REDIRECT_WINDOW_MS + 1001);
  assert.equal(later.allowed, true);
  assert.deepEqual(later.next, [t0 + AUTO_REDIRECT_WINDOW_MS + 1001]);
});

test('lo guardado roto o del futuro no traba el ingreso', () => {
  const now = 5_000_000;
  for (const junk of [null, 'x', {}, [null, 'a', NaN, now + 60_000]]) {
    const { allowed, next } = allowAutoRedirect(junk, now);
    assert.equal(allowed, true);
    assert.deepEqual(next, [now]);
  }
});
