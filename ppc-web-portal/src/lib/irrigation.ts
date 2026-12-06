// Riego por pulsos: cuentas y textos que comparten el panel y la lista.
// Las mismas cuentas que hace la placa (lib/ppc-irrigation/src/core/Dosing.h).

// Tope de un pulso en la placa (IrrigationService::MAX_SECONDS)
export const MAX_SECONDS = 3600;
export const MIN_LPH = 0.1;
export const MAX_LPH = 100;
export const MAX_DRIPPERS = 1000;

// Segundos para entregar ml por gotero con goteros de lph L/h
export const secondsForMl = (ml: number, lph: number) => Math.max(1, Math.round((ml * 3.6) / lph));

// mL que entrega un gotero en ese tiempo
export const mlForSeconds = (seconds: number, lph: number) => (seconds * lph) / 3.6;

const decimals = (digits: number) => new Intl.NumberFormat('es-AR', { maximumFractionDigits: digits });

// "250 mL", "13,3 mL", "1,5 L". Las cantidades chicas llevan un decimal: sin él,
// "13 mL por planta · 80 mL en total" (6 goteros) parece una cuenta mal hecha.
export function formatVolume(ml: number): string {
  if (ml >= 1000) return `${decimals(2).format(ml / 1000)} L`;
  return `${decimals(ml < 100 ? 1 : 0).format(ml)} mL`;
}

// "45 s", "3 min 45 s", "1 h 5 min"
export function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return m > 0 ? `${h} h ${m} min` : `${h} h`;
  if (m > 0) return s > 0 ? `${m} min ${s} s` : `${m} min`;
  return `${s} s`;
}

// "03:45" (o "1:03:45")
export function formatClock(totalSeconds: number): string {
  const seconds = Math.max(0, Math.ceil(totalSeconds));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const pad = (n: number) => n.toString().padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

// Número escrito por una persona: acepta coma o punto. NaN si no es un número.
export function parseNumber(text: string): number {
  const clean = text.trim().replace(',', '.');
  return clean === '' ? NaN : Number(clean);
}

// Cómo terminó un riego, con las palabras de la placa (irrigation::resultName)
export const RESULT_TEXT = {
  none: '',
  ok: 'completo',
  stopped: 'cortado a mano',
  interrupted: 'interrumpido: apagaron la salida',
  guard: 'lo cerró el guardián de la placa',
  restart: 'cortado por un reinicio de la placa',
} as const;

// Quién pidió el riego
export const SOURCE_TEXT = { manual: 'a mano', schedule: 'programado' } as const;
