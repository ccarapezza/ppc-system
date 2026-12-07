// El correo de las invitaciones, mandado de verdad por SMTP a un servidor de
// prueba (Mailpit) que no le entrega nada a nadie.  npm run test:db
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { createDb } from '../../src/lib/server/db.ts';
import { migrate } from '../../src/lib/server/groups/schema.ts';
import { createGroupService } from '../../src/lib/server/groups/service.ts';
import { mailSetup } from '../../src/lib/server/mail/config.ts';
import { createMailer } from '../../src/lib/server/mail/mailer.ts';
import { fakeLinker } from './linker.mjs';
import { mailbox } from './mailpit.mjs';

const db = createDb(process.env.TEST_DATABASE_URL, { max: 4 });
const inbox = mailbox(process.env.TEST_MAIL_API);
const PORTAL = 'https://app.ejemplo.test';
const smtp = (extra = {}) => {
  const setup = mailSetup({
    SMTP_HOST: '127.0.0.1', SMTP_PORT: process.env.TEST_MAIL_SMTP_PORT, SMTP_SECURITY: 'none',
    MAIL_FROM: 'PPC <invitaciones@ejemplo.test>', PORTAL_URL: PORTAL, ...extra,
  });
  assert.equal(setup.state, 'on', JSON.stringify(setup));
  return createMailer(setup.config);
};
const person = (sub, givenName, email = `${givenName.toLowerCase()}@ejemplo.test`) => ({ sub, givenName, name: `${givenName} Prueba`, email });
const ana = person('u-ana', 'Ana');
const beto = person('u-beto', 'Beto');

let logs;
const service = (mail) => createGroupService({ db, linker: fakeLinker(), mode: 'apply', mail, log: (line) => logs.push(line) });

before(() => migrate(db));
beforeEach(async () => {
  await db.query('TRUNCATE groups, group_members, group_boards, revoked_links, invitations, invitation_log, meta CASCADE');
  await inbox.clear();
  logs = [];
});
after(() => db.close());

test('la invitación llega por correo, y con el link del correo la persona se une', async () => {
  const groups = service(smtp());
  const { groupId } = await groups.linkBoard(ana, 'p1');
  await groups.renameGroup(ana, groupId, 'Indoor & carpa');
  const issued = await groups.invite(ana, groupId, beto.email, 'member');
  assert.equal(issued.mail, 'sent');

  const [mail, ...others] = await inbox.waitFor(1);
  assert.equal(others.length, 0);
  assert.deepEqual([mail.From.Name, mail.From.Address], ['PPC', 'invitaciones@ejemplo.test']);
  assert.deepEqual(mail.To.map((to) => to.Address), [beto.email]);
  assert.deepEqual(mail.ReplyTo.map((to) => to.Address), [ana.email]);
  assert.deepEqual([...(mail.Cc ?? []), ...(mail.Bcc ?? [])], []);
  assert.equal(mail.Subject, 'Ana Prueba te invitó al grupo «Indoor & carpa» en PPC');
  assert.ok(mail.Text.includes('Ana Prueba (ana@ejemplo.test) te invitó a sumarte al grupo «Indoor & carpa» en PPC.'));
  assert.ok(mail.HTML.includes('Indoor &amp; carpa'));
  assert.equal((mail.Attachments ?? []).length + (mail.Inline ?? []).length, 0);

  // El link del texto y el del botón son el mismo, y es el de la invitación
  const inText = mail.Text.match(/https:\/\/app\.ejemplo\.test\/invitacion#([A-Za-z0-9_-]{43})/);
  const inHtml = mail.HTML.match(/href="https:\/\/app\.ejemplo\.test\/invitacion#([A-Za-z0-9_-]{43})"/);
  assert.equal(inText[1], issued.token);
  assert.equal(inHtml[1], issued.token);
  assert.deepEqual(await groups.acceptInvitation(beto, inText[1]), { groupId, group: 'Indoor & carpa', role: 'member', already: false });
});

test('reenviar manda otro correo con un link nuevo; el del primero deja de servir', async () => {
  const groups = service(smtp());
  const { groupId } = await groups.linkBoard(ana, 'p1');
  const first = await groups.invite(ana, groupId, beto.email, 'member');
  const second = await groups.resendInvitation(ana, groupId, first.invitation.id);
  assert.equal(second.mail, 'sent');
  const mails = await inbox.waitFor(2);
  assert.equal(mails.length, 2);
  const tokens = mails.map((mail) => mail.Text.match(/invitacion#([A-Za-z0-9_-]{43})/)[1]).sort();
  assert.deepEqual(tokens, [first.token, second.token].sort());
  await assert.rejects(groups.acceptInvitation(beto, first.token), (err) => err.code === 'invitation_gone');
  assert.equal((await groups.acceptInvitation(beto, second.token)).already, false);
});

test('si el email de quien invita no tiene forma de email, el correo sale sin «responder a»', async () => {
  const groups = service(smtp());
  const odd = { ...ana, email: 'ana sin arroba' };
  const { groupId } = await groups.linkBoard(odd, 'p1');
  assert.equal((await groups.invite(odd, groupId, beto.email, 'member')).mail, 'sent');
  const [mail] = await inbox.waitFor(1);
  assert.deepEqual(mail.ReplyTo ?? [], []);
  assert.equal(mail.Text.includes('ana sin arroba'), false);
  assert.ok(mail.Text.startsWith('Ana Prueba te invitó'));
});

test('si el servidor de correo no contesta, la invitación queda y se avisa que no salió', async () => {
  // Un puerto donde no escucha nadie
  const groups = service(smtp({ SMTP_PORT: '9' }));
  const { groupId } = await groups.linkBoard(ana, 'p1');
  const started = Date.now();
  const issued = await groups.invite(ana, groupId, beto.email, 'member');
  assert.equal(issued.mail, 'failed');
  assert.ok(Date.now() - started < 16000, 'no deja esperando a quien invita');
  assert.ok(logs.some((line) => line.includes('no se pudo mandar el correo')));
  assert.equal(logs.some((line) => line.includes(issued.token)), false);
  assert.equal((await inbox.messages()).length, 0);
  // El link sirve igual, mandado a mano
  assert.equal((await groups.acceptInvitation(beto, issued.token)).already, false);
});

test('si el servidor de correo atiende y no dice nada, quien invita no queda esperando', async () => {
  const sockets = new Set();
  const silent = createServer((socket) => sockets.add(socket));
  await new Promise((resolve) => silent.listen(0, '127.0.0.1', resolve));
  try {
    const groups = service(smtp({ SMTP_PORT: String(silent.address().port) }));
    const { groupId } = await groups.linkBoard(ana, 'p1');
    const started = Date.now();
    const issued = await groups.invite(ana, groupId, beto.email, 'member');
    assert.equal(issued.mail, 'failed');
    assert.ok(Date.now() - started < 16000, `tardó ${Date.now() - started} ms`);
    assert.equal(sockets.size, 1, 'llegó a conectarse');
    assert.equal((await groups.acceptInvitation(beto, issued.token)).already, false);
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => silent.close(resolve));
  }
});

test('pasado el tope de correos por hora, la invitación se crea pero no se manda', async () => {
  const groups = service(smtp({ MAIL_MAX_PER_HOUR: '2' }));
  const { groupId } = await groups.linkBoard(ana, 'p1');
  const sent = [];
  for (let i = 0; i < 3; i += 1) sent.push((await groups.invite(ana, groupId, `persona${i}@ejemplo.test`, 'member')).mail);
  assert.deepEqual(sent, ['sent', 'sent', 'failed']);
  assert.equal((await inbox.waitFor(2)).length, 2);
  assert.ok(logs.some((line) => line.includes('tope de 2 correos por hora')));
});
