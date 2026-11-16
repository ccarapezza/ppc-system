// Sólo servidor. Límite de intentos fallidos de vinculación por usuario,
// para que no se pueda adivinar un código por fuerza bruta (el código tiene
// 30 bits y rota cada 5 minutos). En memoria: alcanza con un solo proceso.
const WINDOW_MS = 10 * 60 * 1000;
const MAX_FAILURES = 5;

const failures = new Map<string, number[]>();

function recent(userId: string): number[] {
  const now = Date.now();
  const list = (failures.get(userId) ?? []).filter((t) => now - t < WINDOW_MS);
  if (list.length) failures.set(userId, list);
  else failures.delete(userId);
  return list;
}

export function isBlocked(userId: string): boolean {
  return recent(userId).length >= MAX_FAILURES;
}

export function registerFailure(userId: string) {
  failures.set(userId, [...recent(userId), Date.now()]);
}
