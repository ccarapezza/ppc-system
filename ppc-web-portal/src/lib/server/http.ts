// Sólo servidor. Lo común de las rutas de grupos: quién pide, el servicio y
// cómo se contesta un error.
import { NextResponse } from 'next/server';
import { AuthError, requireUser } from './auth';
import type { AuthUser } from './auth';
import { isGroupError } from './groups/errors';
import { groups } from './groups/runtime';
import type { GroupService } from './groups/service';

export const json = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

// Lo que mide, como mucho, el cuerpo de un pedido: son un nombre, un código o un email
const MAX_BODY_BYTES = 16 * 1024;

// Cuerpo del pedido como objeto; vacío si no vino, no es JSON o es más grande
// de lo que tiene sentido (no se lo termina de leer)
export async function readBody(request: Request): Promise<Record<string, unknown>> {
  const reader = request.body?.getReader();
  if (!reader) return {};
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      return {};
    }
    chunks.push(value);
  }
  let body: unknown = null;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch { /* no es JSON */ }
  return body !== null && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}

// Pedidos de una misma cuenta que se atienden a la vez; los que llegan de más
// reciben 429. La base del portal tiene pocas conexiones y cada pedido usa una
// por unos milisegundos: el tope acota la cola que una sola cuenta puede
// armarles delante a las demás (no llega a impedir que por un instante las use
// todas: el portal abre varios pedidos a la vez y un tope más bajo lo cortaría).
const MAX_AT_ONCE = 6;
const atOnce = new Map<string, number>();

// La falla vino de OpenRemote (ver LinkerError), no del portal
const fromCloud = (err: unknown) => typeof err === 'object' && err !== null && (err as { cloud?: unknown }).cloud === true;

// Contesta lo que devuelva `work`. Un pedido que no se puede cumplir, con su
// propio estado y texto; cualquier otra falla, 502 si fue OpenRemote y 500 si no.
async function answer(work: () => Promise<object>, okStatus: number): Promise<NextResponse> {
  try {
    return json(await work(), okStatus);
  } catch (err) {
    if (isGroupError(err)) return json({ error: err.message, code: err.code, ...err.extra }, err.status);
    console.error('[grupos] pedido fallido:', err);
    const cloud = fromCloud(err);
    return json(
      { error: cloud ? 'La nube no respondió. Probá de nuevo en un momento.' : 'No se pudo completar. Probá de nuevo en un momento.' },
      cloud ? 502 : 500,
    );
  }
}

const sessionExpired = () => json({ error: 'Tu sesión venció, volvé a ingresar.' }, 401);

// Corre `work` con la cuenta que pide y el servicio de grupos. Sin sesión
// válida contesta 401.
export async function withGroups(
  request: Request,
  work: (person: AuthUser, service: GroupService) => Promise<object>,
  okStatus = 200,
): Promise<NextResponse> {
  let person: AuthUser;
  try {
    person = await requireUser(request);
  } catch (err) {
    if (err instanceof AuthError) return sessionExpired();
    throw err;
  }
  const running = atOnce.get(person.sub) ?? 0;
  if (running >= MAX_AT_ONCE) {
    return json({ error: 'Hay demasiados pedidos a la vez. Probá de nuevo en un momento.', code: 'too_many_requests' }, 429);
  }
  atOnce.set(person.sub, running + 1);
  try {
    return await answer(async () => work(person, await groups()), okStatus);
  } finally {
    const left = (atOnce.get(person.sub) ?? 1) - 1;
    if (left > 0) atOnce.set(person.sub, left);
    else atOnce.delete(person.sub);
  }
}

// Como withGroups, para lo que se puede pedir sin sesión (ver una invitación).
// Si el pedido trae un token tiene que servir: la cuenta llega en `person`.
export async function withGroupsOpen(
  request: Request,
  work: (person: AuthUser | null, service: GroupService) => Promise<object>,
): Promise<NextResponse> {
  let person: AuthUser | null = null;
  if (request.headers.has('authorization')) {
    try {
      person = await requireUser(request);
    } catch (err) {
      if (err instanceof AuthError) return sessionExpired();
      throw err;
    }
  }
  return answer(async () => work(person, await groups()), 200);
}
