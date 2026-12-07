// El correo de las invitaciones: configuración y plantilla.  npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mailSetup, parseFrom } from '../src/lib/server/mail/config.ts';
import { escapeHtml, inertHtml, oneLine, renderInvitation } from '../src/lib/server/mail/invitationMail.ts';
import { hourlyBudget, invitationLink } from '../src/lib/server/mail/mailer.ts';

const FULL = {
  SMTP_HOST: 'smtp.ejemplo.test', SMTP_USER: 'usuario', SMTP_PASSWORD: 'clave',
  MAIL_FROM: 'PPC <invitaciones@ejemplo.test>', PORTAL_URL: 'https://app.ejemplo.test',
};

test('sin SMTP_HOST el portal no manda correo, y no es un error', () => {
  assert.deepEqual(mailSetup({}), { state: 'off' });
  assert.deepEqual(mailSetup({ SMTP_HOST: '  ', MAIL_FROM: 'x' }), { state: 'off' });
});

test('con los datos del servicio queda configurado: 587 con STARTTLS si no se dice otra cosa', () => {
  assert.deepEqual(mailSetup(FULL), {
    state: 'on',
    config: {
      host: 'smtp.ejemplo.test', port: 587, security: 'starttls', user: 'usuario', password: 'clave',
      from: 'PPC <invitaciones@ejemplo.test>', portalUrl: 'https://app.ejemplo.test', maxPerHour: 120,
    },
  });
  assert.equal(mailSetup({ ...FULL, SMTP_PORT: '465' }).config.security, 'tls');
  assert.equal(mailSetup({ ...FULL, SMTP_PORT: '2525', SMTP_SECURITY: 'TLS' }).config.security, 'tls');
  assert.equal(mailSetup({ ...FULL, PORTAL_URL: 'https://app.ejemplo.test/' }).config.portalUrl, 'https://app.ejemplo.test');
  assert.equal(mailSetup({ ...FULL, MAIL_MAX_PER_HOUR: '30' }).config.maxPerHour, 30);
  // Un servidor de prueba, sin cifrar y sin clave
  const local = mailSetup({ SMTP_HOST: '127.0.0.1', SMTP_PORT: '1025', SMTP_SECURITY: 'none', MAIL_FROM: 'ppc@ejemplo.test', PORTAL_URL: 'http://localhost:3001' });
  assert.equal(local.state, 'on');
  assert.equal('user' in local.config, false);
});

test('una configuración a medias no manda nada y dice qué falta', () => {
  const problems = (env) => {
    const setup = mailSetup(env);
    assert.equal(setup.state, 'bad', JSON.stringify(env));
    return setup.problems.join(' | ');
  };
  assert.match(problems({ SMTP_HOST: 'smtp.ejemplo.test' }), /falta MAIL_FROM.*falta PORTAL_URL/);
  assert.match(problems({ ...FULL, SMTP_PASSWORD: '' }), /van juntos/);
  assert.match(problems({ ...FULL, SMTP_USER: '' }), /van juntos/);
  assert.match(problems({ ...FULL, SMTP_PORT: 'abc' }), /SMTP_PORT/);
  assert.match(problems({ ...FULL, SMTP_PORT: '70000' }), /SMTP_PORT/);
  assert.match(problems({ ...FULL, SMTP_SECURITY: 'ssl' }), /SMTP_SECURITY/);
  // Sin cifrar, la clave viajaría a la vista
  assert.match(problems({ ...FULL, SMTP_SECURITY: 'none' }), /sin cifrar/);
  assert.match(problems({ ...FULL, MAIL_FROM: 'PPC' }), /MAIL_FROM/);
  assert.match(problems({ ...FULL, MAIL_FROM: 'PPC <a@ejemplo.test>\nBcc: otra@ejemplo.test' }), /MAIL_FROM/);
  assert.match(problems({ ...FULL, PORTAL_URL: 'app.ejemplo.test' }), /PORTAL_URL/);
  assert.match(problems({ ...FULL, PORTAL_URL: 'https://app.ejemplo.test/portal' }), /PORTAL_URL/);
  assert.match(problems({ ...FULL, PORTAL_URL: 'javascript:alert(1)' }), /PORTAL_URL/);
  assert.match(problems({ ...FULL, MAIL_MAX_PER_HOUR: '0' }), /MAIL_MAX_PER_HOUR/);
});

test('el remitente: con nombre o la dirección sola', () => {
  assert.deepEqual(parseFrom('PPC <invitaciones@ejemplo.test>'), { name: 'PPC', address: 'invitaciones@ejemplo.test' });
  assert.deepEqual(parseFrom(' invitaciones@ejemplo.test '), { name: '', address: 'invitaciones@ejemplo.test' });
  for (const bad of ['', 'PPC', 'PPC <no-es-email>', 'a@b', 'PPC <a@ejemplo.test> <b@ejemplo.test>', 'a@ejemplo.test, b@ejemplo.test']) {
    assert.equal(parseFrom(bad), null, bad);
  }
});

test('el link del correo es el de la invitación, con el token después del #', () => {
  assert.equal(invitationLink('https://app.ejemplo.test', 'abc'), 'https://app.ejemplo.test/invitacion#abc');
});

const DATA = {
  to: 'beto@ejemplo.test',
  link: 'https://app.ejemplo.test/invitacion#TOKEN',
  group: 'Indoor de Ana',
  role: 'member',
  invitedBy: 'Ana Prueba',
  inviterEmail: 'ana@ejemplo.test',
  expiresAt: new Date('2026-12-14T21:05:03Z'),
  portalUrl: 'https://app.ejemplo.test',
};

test('el correo dice quién invita, a qué grupo, con qué rol y hasta cuándo, y lleva el link', () => {
  const mail = renderInvitation(DATA);
  assert.equal(mail.subject, 'Ana Prueba te invitó al grupo «Indoor de Ana» en PPC');
  for (const part of [mail.text, mail.html]) {
    assert.ok(part.includes('Ana Prueba'), 'quién');
    assert.ok(part.includes('ana@ejemplo.test'), 'su email');
    assert.ok(part.includes('Indoor de Ana'), 'grupo');
    assert.ok(part.includes('Miembro'), 'rol');
    assert.ok(part.includes('14 de diciembre'), 'hasta cuándo');
    assert.ok(part.includes('beto@ejemplo.test'), 'para quién');
    assert.ok(part.includes(DATA.link), 'link');
    assert.ok(part.includes('ignorá este correo'), 'se puede ignorar');
    assert.ok(part.includes('no lo reenvíes'), 'es personal');
  }
  // El único link del HTML es el de la invitación
  const links = [...mail.html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(links, [DATA.link]);
  assert.equal(/<script|<img|<form|javascript:/i.test(mail.html), false);
});

test('el vencimiento se dice en la hora de Argentina', () => {
  // 01:30 UTC del 15 todavía es el 14 en Argentina
  assert.ok(renderInvitation({ ...DATA, expiresAt: new Date('2026-12-15T01:30:00Z') }).text.includes('hasta el 14 de diciembre'));
  assert.ok(renderInvitation({ ...DATA, expiresAt: new Date('2026-12-15T03:30:00Z') }).text.includes('hasta el 15 de diciembre'));
});

test('lo que escriben las personas va como texto: nada se vuelve HTML ni encabezado', () => {
  const nasty = {
    ...DATA,
    group: '<b>Grupo</b> & "amigos"',
    invitedBy: 'Ana <script>alert(1)</script>\r\nBcc: otra@ejemplo.test',
    inviterEmail: 'ana@ejemplo.test',
    to: "o'brien@ejemplo.test",
  };
  const mail = renderInvitation(nasty);
  assert.equal(/[\r\n]/.test(mail.subject), false);
  assert.equal(mail.html.includes('<script>'), false);
  assert.equal(mail.html.includes('<b>Grupo</b>'), false);
  assert.ok(mail.html.includes('&lt;b&gt;Grupo&lt;/b&gt; &amp; &quot;amigos&quot;'));
  assert.ok(mail.html.includes('o&#39;brien@ejemplo.test'));
  assert.deepEqual([...mail.html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]), [DATA.link]);
  // Sin nombre ni email de quien invita, el correo igual se entiende
  const bare = renderInvitation({ ...DATA, invitedBy: '', inviterEmail: '' });
  assert.equal(bare.subject, 'Alguien te invitó al grupo «Indoor de Ana» en PPC');
  assert.equal(bare.text.includes('()'), false);
});

test('un nombre con forma de dirección no queda entero en el HTML: el programa de correo no lo vuelve link', () => {
  const bait = { ...DATA, group: 'Premio: www.premio.ejemplo.com', invitedBy: 'Soporte http://premio.ejemplo.com avisos@premio.ejemplo.com' };
  const mail = renderInvitation(bait);
  // Fuera del título y del texto oculto de la vista previa, que ningún programa convierte
  const visible = mail.html.replace(/<title>.*?<\/title>/s, '').replace(/<div style="display:none.*?<\/div>/s, '');
  for (const whole of ['premio.ejemplo', 'ejemplo.com', 'http:', '@premio']) assert.equal(visible.includes(whole), false, whole);
  // Se lee igual: sacando las etiquetas queda el nombre como se escribió
  const read = visible.replace(/<[^>]+>/g, '');
  assert.ok(read.includes('Premio: www.premio.ejemplo.com'));
  assert.ok(read.includes('Soporte http://premio.ejemplo.com avisos@premio.ejemplo.com te invitó a sumarte.'));
  assert.deepEqual([...mail.html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]), [DATA.link]);
  assert.equal(inertHtml('a.b:c@d & <e>'), 'a<span>.</span>b<span>:</span>c<span>@</span>d &amp; &lt;e&gt;');
  // El email de quien invita y el de la persona invitada sí van enteros
  assert.ok(renderInvitation(DATA).html.includes('(ana@ejemplo.test)'));
});

test('escapar y dejar en una línea', () => {
  assert.equal(escapeHtml(`<a href="x">Tom & Jerry's</a>`), '&lt;a href=&quot;x&quot;&gt;Tom &amp; Jerry&#39;s&lt;/a&gt;');
  assert.equal(oneLine('  uno\r\ndos tres​  cuatro '), 'uno dos tres cuatro');
  assert.equal(oneLine('abcdef', 3), 'abc');
});

test('el tope de correos por hora corta, y pasada la hora vuelve a dejar', () => {
  const allowed = hourlyBudget(3);
  const start = 5_000_000;
  assert.deepEqual([allowed(start), allowed(start + 1), allowed(start + 2), allowed(start + 3)], [true, true, true, false]);
  assert.equal(allowed(start + 59 * 60 * 1000), false);
  assert.equal(allowed(start + 60 * 60 * 1000 + 1), true);
});
