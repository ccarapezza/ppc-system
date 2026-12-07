// Sólo servidor. Límite de intentos fallidos de vinculación, para que no se
// pueda adivinar un código por fuerza bruta (el código tiene 30 bits y rota
// cada 5 minutos). Se cuenta por cuenta, por dirección de red y en total: el
// registro es abierto, así que una sola persona puede tener muchas cuentas.
// Y un tope de pedidos por cuenta o por red para lo que no pide sesión (allowRequest).
// En memoria: alcanza con un solo proceso.
const WINDOW_MS = 10 * 60 * 1000;
const MAX_PER_ACCOUNT = 5;
const MAX_PER_ADDRESS = 30;
const MAX_IN_TOTAL = 300;
// Cada cuántos intentos se limpian las claves que ya no tienen nada reciente
const SWEEP_EVERY = 500;

const failures = new Map<string, number[]>();
let sinceSweep = 0;

function recent(key: string, now: number): number[] {
  const list = (failures.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (list.length) failures.set(key, list);
  else failures.delete(key);
  return list;
}

function sweep(now: number) {
  sinceSweep = 0;
  for (const key of [...failures.keys()]) recent(key, now);
}

export interface Attempt {
  // El intento salió bien: no cuenta como fallido
  forgive(): void;
}

// Anota un intento, o devuelve null si ya hubo demasiados fallidos. El intento
// cuenta como fallido desde ya (y no al saber el resultado): así una ráfaga de
// pedidos simultáneos no pasa toda antes de que se anote el primero.
export function startAttempt(userId: string, address: string | null, now: number = Date.now()): Attempt | null {
  sinceSweep += 1;
  if (sinceSweep >= SWEEP_EVERY) sweep(now);
  const keys: [string, number][] = [[`cuenta:${userId}`, MAX_PER_ACCOUNT], ['total', MAX_IN_TOTAL]];
  if (address) keys.push([`red:${address}`, MAX_PER_ADDRESS]);
  if (keys.some(([key, max]) => recent(key, now).length >= max)) return null;
  for (const [key] of keys) failures.set(key, [...recent(key, now), now]);
  let forgiven = false;
  return {
    forgive() {
      if (forgiven) return;
      forgiven = true;
      for (const [key] of keys) {
        const list = failures.get(key) ?? [];
        const index = list.lastIndexOf(now);
        if (index >= 0) list.splice(index, 1);
        if (list.length) failures.set(key, list);
        else failures.delete(key);
      }
    },
  };
}

// Un tope de pedidos por clave (una cuenta o una red) dentro de `scope`: cuenta
// el pedido y devuelve si todavía entra. Mismo período que arriba. Sin clave
// no hay a quién contarle, y pasa.
// No lleva un tope en total: lo agotaría cualquiera, y dejaría a todos afuera.
export function allowRequest(scope: string, key: string | null, max: number, now: number = Date.now()): boolean {
  if (!key) return true;
  sinceSweep += 1;
  if (sinceSweep >= SWEEP_EVERY) sweep(now);
  const name = `${scope}:${key}`;
  const list = recent(name, now);
  if (list.length >= max) return false;
  failures.set(name, [...list, now]);
  return true;
}

// La red de una dirección: en IPv6, sus primeros 64 bits. Quien tiene una
// conexión IPv6 dispone de todas las direcciones de su /64, así que contar por
// dirección sería no contar.
export function networkOf(address: string): string {
  const text = address.trim().toLowerCase();
  if (!text.includes(':')) return text;
  // Una IPv4 escrita como IPv6
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(text);
  if (mapped) return mapped[1];
  const [head, tail] = text.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return `${groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

// Red de quien hace el pedido, según el túnel de Cloudflare (o el proxy que
// haya adelante). null si no viene: ahí sólo corren los otros límites.
export function clientAddress(request: Request): string | null {
  const direct = request.headers.get('cf-connecting-ip')?.trim();
  if (direct) return networkOf(direct.slice(0, 64));
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded ? networkOf(forwarded.slice(0, 64)) : null;
}
