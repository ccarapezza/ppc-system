// El correo de una invitación, en texto y en HTML. Puro: no manda nada.
//
// Todo lo que viene de las personas (nombres, grupo, emails) va como texto,
// escapado en el HTML. El único link es el de la invitación: los nombres van
// además partidos (inertHtml) para que el programa de correo de quien lo
// recibe no convierta en link un nombre con forma de dirección.
import type { Role } from '../groups/rules.ts';

export interface InvitationMailData {
  // A quién va
  to: string;
  // https://portal/invitacion#<token>
  link: string;
  group: string;
  role: Role;
  // Nombre y email de quien invita, tal como los declara su cuenta
  invitedBy: string;
  inviterEmail: string;
  expiresAt: Date;
  // Dirección del portal, para el pie
  portalUrl: string;
}

export interface RenderedMail {
  subject: string;
  text: string;
  html: string;
}

const ROLE: Record<Role, { label: string; can: string }> = {
  member: { label: 'Miembro', can: 'vas a ver las placas del grupo y a manejarlas (salidas, riego y ajustes)' },
  owner: { label: 'Dueño', can: 'además de ver y manejar las placas, vas a poder invitar y quitar personas, y vincular o desvincular placas' },
};

// Los vencimientos se dicen en la hora de Argentina, donde está quien usa PPC
const DAY = new Intl.DateTimeFormat('es-AR', { day: 'numeric', month: 'long', timeZone: 'America/Argentina/Buenos_Aires' });

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char);
}

// Un nombre que escribió una persona, para el HTML: escapado, y con los signos
// con que se arma una dirección (. : @) cada uno en su propio elemento. Se lee
// igual, pero "premio.ejemplo.com" deja de parecerle una dirección al
// programa de correo, que si no la vuelve un link sola.
export function inertHtml(text: string): string {
  return escapeHtml(text).replace(/[.:@]/g, '<span>$&</span>');
}

// Una sola línea, sin caracteres de control: para el asunto y los encabezados
export function oneLine(text: string, max = 200): string {
  return [...text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim()].slice(0, max).join('');
}

export function renderInvitation(data: InvitationMailData): RenderedMail {
  const who = oneLine(data.invitedBy, 80) || 'Alguien';
  const group = oneLine(data.group, 80);
  const role = ROLE[data.role];
  const until = DAY.format(data.expiresAt);
  const inviterEmail = oneLine(data.inviterEmail, 254);
  const from = inviterEmail ? `${who} (${inviterEmail})` : who;

  const subject = oneLine(`${who} te invitó al grupo «${group}» en PPC`, 180);

  const text = [
    `${from} te invitó a sumarte al grupo «${group}» en PPC.`,
    '',
    `Entrás como ${role.label}: ${role.can}.`,
    '',
    'Para ver la invitación y unirte, abrí este link:',
    data.link,
    '',
    `Sirve una sola vez, hasta el ${until}, y es para ${data.to}. Es personal: no lo reenvíes.`,
    '',
    'El nombre y el email de quien invita son los que esa persona cargó en su cuenta. Si no la conocés o no esperabas esta invitación, ignorá este correo: no pasa nada.',
    '',
    'PPC · Power Plant Control',
    data.portalUrl,
    '',
  ].join('\n');

  const e = escapeHtml;
  const fromHtml = inviterEmail ? `${inertHtml(who)} (${e(inviterEmail)})` : inertHtml(who);
  const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no, url=no">
<title>${e(subject)}</title>
</head>
<body style="margin:0;padding:0;background:#f2f6f4;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${e(`${who} te invitó a «${group}». Sirve hasta el ${until}.`)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f2f6f4;">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #dde4e7;border-radius:14px;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0c1b26;">
<tr><td style="background:#0e5c43;padding:22px 26px;color:#ffffff;">
<div style="font-size:12px;letter-spacing:2px;text-transform:uppercase;opacity:0.85;">Invitación a un grupo</div>
<div style="font-size:24px;font-weight:700;line-height:1.25;margin-top:6px;">${inertHtml(group)}</div>
<div style="font-size:15px;line-height:1.5;margin-top:6px;"><strong>${inertHtml(who)}</strong> te invitó a sumarte.</div>
</td></tr>
<tr><td style="padding:22px 26px 6px;font-size:15px;line-height:1.6;">
<p style="margin:0 0 14px;">Entrás como <strong>${e(role.label)}</strong>: ${e(role.can)}.</p>
<p style="margin:0 0 20px;"><a href="${e(data.link)}" style="display:inline-block;background:#0c1b26;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:9px;">Ver la invitación</a></p>
<p style="margin:0 0 14px;color:#44545e;">Sirve una sola vez, hasta el ${e(until)}, y es para <strong style="color:#0c1b26;">${e(data.to)}</strong>. Es personal: no lo reenvíes.</p>
<p style="margin:0 0 14px;color:#44545e;font-size:13px;">Si el botón no anda, copiá este link en el navegador:<br><span style="word-break:break-all;color:#0c1b26;">${e(data.link)}</span></p>
</td></tr>
<tr><td style="padding:14px 26px 22px;border-top:1px solid #dde4e7;font-size:13px;line-height:1.6;color:#44545e;">
<p style="margin:0 0 8px;">Quien invita: ${fromHtml}. Son el nombre y el email que esa persona cargó en su cuenta.</p>
<p style="margin:0;">Si no la conocés o no esperabas esta invitación, ignorá este correo: no pasa nada.</p>
</td></tr>
</table>
<div style="max-width:520px;padding:14px 4px 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12px;color:#44545e;text-align:left;">PPC · Power Plant Control · ${e(data.portalUrl)}</div>
</td></tr>
</table>
</body>
</html>
`;

  return { subject, text, html };
}
