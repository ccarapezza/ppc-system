// Sólo servidor. Manda el correo de las invitaciones por SMTP (nodemailer).
// Implementa el MailPort del servicio de grupos: si el envío falla, quien
// invita se entera y manda el link a mano.
import nodemailer from 'nodemailer';
import { cleanEmail } from '../groups/rules.ts';
import type { InvitationMail, MailPort } from '../groups/service.ts';
import type { MailConfig } from './config.ts';
import { renderInvitation } from './invitationMail.ts';

const HOUR_MS = 60 * 60 * 1000;
// Lo que espera un envío antes de darse por vencido: quien invita está mirando
const SEND_TIMEOUT_MS = 15_000;

export function invitationLink(portalUrl: string, token: string): string {
  return `${portalUrl}/invitacion#${token}`;
}

// Un tope de correos por hora entre todos, además de los topes por persona y
// por grupo: si algo falla en esos, el portal no se vuelve una fuente de spam.
export function hourlyBudget(max: number): (now?: number) => boolean {
  let sent: number[] = [];
  return (now = Date.now()) => {
    sent = sent.filter((at) => now - at < HOUR_MS);
    if (sent.length >= max) return false;
    sent.push(now);
    return true;
  };
}

export function createMailer(config: MailConfig): MailPort {
  const transport = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.security === 'tls',
    // starttls: sin cifrado no manda; none: ni lo intenta (servidor de prueba)
    requireTLS: config.security === 'starttls',
    ignoreTLS: config.security === 'none',
    ...(config.user ? { auth: { user: config.user, pass: config.password ?? '' } } : {}),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    // El correo no lleva adjuntos ni nada que leer del disco o de la red
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  const allowed = hourlyBudget(config.maxPerHour);

  return {
    async sendInvitation(mail: InvitationMail): Promise<void> {
      if (!allowed()) throw new Error(`se llegó al tope de ${config.maxPerHour} correos por hora`);
      // Responder le escribe a quien invitó, si su email tiene forma de email
      const replyTo = cleanEmail(mail.replyTo);
      const { subject, text, html } = renderInvitation({
        to: mail.to,
        link: invitationLink(config.portalUrl, mail.token),
        group: mail.group,
        role: mail.role,
        invitedBy: mail.invitedBy,
        inviterEmail: replyTo ?? '',
        expiresAt: mail.expiresAt,
        portalUrl: config.portalUrl,
      });
      await transport.sendMail({
        from: config.from,
        to: mail.to,
        ...(replyTo ? { replyTo } : {}),
        subject,
        text,
        html,
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
    },
  };
}
