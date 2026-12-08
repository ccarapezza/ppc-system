// Sólo servidor. El servicio de grupos del portal, con su base y con
// OpenRemote de verdad. Uno solo por proceso: arranca la primera vez que se
// lo pide (o al levantar el portal, ver src/instrumentation.ts).
import { createDb } from '../db.ts';
import { allLinks, assetOwners, linkAsset, unlinkAsset } from '../openremoteLinker.ts';
import { mailSetup } from '../mail/config.ts';
import { createMailer } from '../mail/mailer.ts';
import { GroupError } from './errors.ts';
import { migrate } from './schema.ts';
import { createGroupService } from './service.ts';
import type { GroupService, MailPort } from './service.ts';
import { parseSyncMode } from './sync.ts';

interface Holder {
  ready?: Promise<GroupService>;
  timer?: ReturnType<typeof setInterval>;
  // La migración de los vínculos viejos ya quedó hecha
  imported?: boolean;
  ticks?: number;
}

// En globalThis: Next puede cargar este módulo más de una vez en el mismo proceso
const KEY = Symbol.for('ppc.groups');
const store = globalThis as unknown as Record<symbol, Holder | undefined>;
const holder: Holder = (store[KEY] ??= {});

const PENDING_EVERY_MS = 60_000;
// Cada cuántas vueltas se reintenta una migración que no se pudo hacer
const IMPORT_RETRY_TICKS = 30;
// Cada cuántas vueltas se borran las invitaciones viejas (una vez por hora)
const PURGE_TICKS = 60;

const brief = (err: unknown) => String(err instanceof Error ? err.message : err).slice(0, 200);

// Pasa a grupos los vínculos que ya existían y deja dicho cómo quedó todo
// comparado con OpenRemote. No cambia ningún vínculo.
async function importAndCompare(service: GroupService, mode: string): Promise<void> {
  try {
    const imported = await service.importLinks();
    holder.imported = imported.status !== 'conflict';
    const audit = await service.audit();
    console.log(
      `[grupos] modo ${mode}: ${audit.groups} grupos y ${audit.boards} placas. Comparado con OpenRemote: ` +
      `faltan ${audit.missing.length} vínculos, sobran ${audit.extra.length}, y hay ${audit.loose.length} de placas sin grupo.` +
      (audit.unread.length ? ` OpenRemote no dejó leer ${audit.unread.length} placas (${audit.unread.join(', ')}).` : ''),
    );
  } catch (err) {
    console.error(`[grupos] no se pudo comparar con OpenRemote: ${brief(err)}`);
  }
}

// Con qué se mandan las invitaciones. Sin correo configurado (o mal
// configurado) no es un error: quien invita copia el link.
function mailer(): MailPort | undefined {
  const setup = mailSetup(process.env);
  if (setup.state === 'on') {
    const { host, port, security, from } = setup.config;
    console.log(`[correo] las invitaciones se mandan por ${host}:${port} (${security}), de parte de ${from}`);
    return createMailer(setup.config);
  }
  if (setup.state === 'bad') {
    console.error(`[correo] la configuración no sirve (${setup.problems.join('; ')}): las invitaciones no se mandan, se copia el link`);
  } else {
    console.log('[correo] sin SMTP configurado: las invitaciones no se mandan, se copia el link');
  }
  return undefined;
}

async function start(): Promise<GroupService> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new GroupError(503, 'no_database', 'El portal no tiene configurada su base de datos.');
  const db = createDb(url);
  try {
    const applied = await migrate(db);
    if (applied.length) console.log(`[grupos] esquema aplicado: ${applied.join(', ')}`);
  } catch (err) {
    await db.close().catch(() => undefined);
    throw err;
  }
  const mode = parseSyncMode(process.env.GROUPS_SYNC);
  const mail = mailer();
  // Con correo, Keycloak verifica los emails (setup_keycloak.py le activa
  // verifyEmail con los mismos datos SMTP): unirse a un grupo lo exige
  if (mail) console.log('[grupos] con correo: para unirse a un grupo hace falta el email verificado, y se invita como Miembro o como Dueño');
  const service = createGroupService({
    db, linker: { assetOwners, allLinks, linkAsset, unlinkAsset }, mode, ...(mail ? { mail, verifiedEmails: true } : {}),
  });

  void importAndCompare(service, mode);
  // Lo que quedó pendiente porque OpenRemote no respondía se completa solo
  holder.timer ??= setInterval(() => {
    holder.ticks = (holder.ticks ?? 0) + 1;
    if (!holder.imported && holder.ticks % IMPORT_RETRY_TICKS === 0) void importAndCompare(service, mode);
    void service.reconcilePending().catch((err) => console.error(`[grupos] pendientes: ${brief(err)}`));
    if (holder.ticks % PURGE_TICKS === 0) {
      void service.purgeInvitations().catch((err) => console.error(`[grupos] limpieza de invitaciones: ${brief(err)}`));
    }
  }, PENDING_EVERY_MS);
  holder.timer.unref?.();
  return service;
}

export function groups(): Promise<GroupService> {
  holder.ready ??= start().catch((err) => {
    // Que el próximo pedido lo intente de nuevo (la base puede estar arrancando)
    holder.ready = undefined;
    throw err;
  });
  return holder.ready;
}

// Al levantar el portal: aplica el esquema y migra sin esperar al primer pedido
export function warmUp(): void {
  groups().catch((err) => console.error(`[grupos] todavía no arrancó: ${brief(err)}`));
}
