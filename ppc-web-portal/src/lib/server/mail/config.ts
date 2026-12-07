// Sólo servidor. Cómo manda correo el portal, leído del entorno. Sin
// SMTP_HOST no manda nada (las invitaciones se copian a mano); con una
// configuración a medias tampoco, y dice qué falta.
//
//   SMTP_HOST       servidor de salida del proveedor de correo
//   SMTP_PORT       587 por defecto
//   SMTP_SECURITY   starttls (por defecto) · tls (por defecto con el puerto 465)
//                   · none (sin cifrar: sólo para un servidor de prueba, sin clave)
//   SMTP_USER       usuario; con su SMTP_PASSWORD
//   MAIL_FROM       remitente: "PPC <invitaciones@ejemplo.com>" o la dirección sola
//   PORTAL_URL      dirección pública del portal, para el link del correo
//   MAIL_MAX_PER_HOUR  tope de correos por hora entre todos (120 por defecto)

export type SmtpSecurity = 'starttls' | 'tls' | 'none';

export interface MailConfig {
  host: string;
  port: number;
  security: SmtpSecurity;
  user?: string;
  password?: string;
  // Remitente, tal como va en el correo
  from: string;
  // Sin barra al final
  portalUrl: string;
  maxPerHour: number;
}

export type MailSetup =
  | { state: 'off' }
  | { state: 'bad'; problems: string[] }
  | { state: 'on'; config: MailConfig };

const ADDRESS = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,}$/;
const value = (raw: string | undefined) => (raw ?? '').trim();

// "Nombre <dirección>" o la dirección sola, en una línea. null si no sirve.
export function parseFrom(raw: string): { name: string; address: string } | null {
  if (/[\r\n]/.test(raw)) return null;
  const named = /^([^<>"]*)<([^<>\s]+)>$/.exec(raw.trim());
  const name = named ? named[1].trim() : '';
  const address = named ? named[2] : raw.trim();
  return ADDRESS.test(address) ? { name, address } : null;
}

export function mailSetup(env: Record<string, string | undefined>): MailSetup {
  const host = value(env.SMTP_HOST);
  if (!host) return { state: 'off' };
  const problems: string[] = [];

  const port = value(env.SMTP_PORT) ? Number(value(env.SMTP_PORT)) : 587;
  if (!Number.isInteger(port) || port < 1 || port > 65535) problems.push('SMTP_PORT no es un puerto');

  const wanted = value(env.SMTP_SECURITY).toLowerCase();
  let security: SmtpSecurity = port === 465 ? 'tls' : 'starttls';
  if (wanted === 'starttls' || wanted === 'tls' || wanted === 'none') security = wanted;
  else if (wanted) problems.push('SMTP_SECURITY tiene que ser starttls, tls o none');

  const user = value(env.SMTP_USER);
  const password = env.SMTP_PASSWORD ?? '';
  if (Boolean(user) !== Boolean(password)) problems.push('SMTP_USER y SMTP_PASSWORD van juntos');
  if (security === 'none' && user) problems.push('SMTP_SECURITY=none mandaría la clave sin cifrar: sólo sirve sin usuario');

  const from = value(env.MAIL_FROM);
  if (!from) problems.push('falta MAIL_FROM');
  else if (!parseFrom(from)) problems.push('MAIL_FROM no es un remitente válido');

  let portalUrl = '';
  try {
    const url = new URL(value(env.PORTAL_URL));
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('protocolo');
    if (url.pathname !== '/' || url.search || url.hash || url.username || url.password) throw new Error('de más');
    portalUrl = url.origin;
  } catch {
    problems.push(value(env.PORTAL_URL) ? 'PORTAL_URL tiene que ser la dirección del portal, sin nada después del dominio' : 'falta PORTAL_URL');
  }

  const max = value(env.MAIL_MAX_PER_HOUR) ? Number(value(env.MAIL_MAX_PER_HOUR)) : 120;
  if (!Number.isInteger(max) || max < 1) problems.push('MAIL_MAX_PER_HOUR tiene que ser un número mayor que cero');

  if (problems.length) return { state: 'bad', problems };
  return {
    state: 'on',
    config: { host, port, security, ...(user ? { user, password } : {}), from, portalUrl, maxPerHour: max },
  };
}
