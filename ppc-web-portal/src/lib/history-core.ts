// Historial de una placa: períodos, series de los sensores y registro de
// riegos. Sin dependencias (ni del navegador ni de otros módulos): se prueba
// con `npm test`.
//
// Los datos salen del historial de OpenRemote (un punto por cada valor que
// mandó la placa). Los sensores se piden ya resumidos por tramos (promedio,
// mínima y máxima); los riegos, uno por uno (atributo irrigation0Event, que
// publica el firmware 1.5 o posterior).

export type RangeKey = '24h' | '7d' | '30d';

export interface RangeSpec {
  key: RangeKey;
  label: string;
  // Cuánto abarca
  ms: number;
  // Cada punto del gráfico resume este tiempo
  bucketMs: number;
  // Lo mismo, como lo pide OpenRemote
  interval: string;
  // Texto para quien mira: "cada 5 minutos"
  bucketText: string;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const RANGES: Record<RangeKey, RangeSpec> = {
  '24h': { key: '24h', label: '24 horas', ms: DAY, bucketMs: 5 * MINUTE, interval: '5 minutes', bucketText: 'cada 5 minutos' },
  '7d': { key: '7d', label: '7 días', ms: 7 * DAY, bucketMs: HOUR, interval: '1 hour', bucketText: 'por hora' },
  '30d': { key: '30d', label: '30 días', ms: 30 * DAY, bucketMs: 6 * HOUR, interval: '6 hours', bucketText: 'cada 6 horas' },
};

export const RANGE_KEYS: RangeKey[] = ['24h', '7d', '30d'];

// Lo que venga en la dirección de la página
export function parseRange(value: unknown): RangeKey {
  return value === '7d' || value === '30d' ? value : '24h';
}

export interface TimeWindow {
  from: number;
  to: number;
}

// La ventana termina en el próximo borde de tramo, para que el último tramo
// (todavía incompleto) entre entero
export function windowFor(range: RangeSpec, nowMs: number): TimeWindow {
  const to = Math.ceil(nowMs / range.bucketMs) * range.bucketMs;
  return { from: to - range.ms, to };
}

// ── Sensores ────────────────────────────────────────────────────────────────

// Un punto como lo devuelve OpenRemote
export interface RawPoint {
  x: number;
  y?: unknown;
}

// Un tramo de una serie: t es el centro del tramo
export interface Sample {
  t: number;
  avg: number;
  min: number;
  max: number;
}

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

// Junta las tres consultas (promedio, mínima, máxima) en una serie ordenada.
// Los tramos sin promedio no existen: la placa no reportó en ese tiempo.
export function mergeSeries(avg: RawPoint[], min: RawPoint[], max: RawPoint[], bucketMs: number): Sample[] {
  const byTime = (points: RawPoint[]) => {
    const map = new Map<number, number>();
    for (const p of points ?? []) if (isNumber(p?.x) && isNumber(p.y)) map.set(p.x, p.y);
    return map;
  };
  const mins = byTime(min);
  const maxs = byTime(max);
  const samples: Sample[] = [];
  for (const [x, value] of byTime(avg)) {
    const lo = mins.get(x) ?? value;
    const hi = maxs.get(x) ?? value;
    samples.push({ t: x + bucketMs / 2, avg: value, min: Math.min(lo, value), max: Math.max(hi, value) });
  }
  return samples.sort((a, b) => a.t - b.t);
}

// Corta la serie donde faltan tramos: cada trozo se dibuja como una línea
// aparte, sin unir por encima del hueco
export function splitSegments(samples: Sample[], bucketMs: number): Sample[][] {
  const segments: Sample[][] = [];
  let current: Sample[] = [];
  for (const sample of samples) {
    if (current.length > 0 && sample.t - current[current.length - 1].t > bucketMs * 1.5) {
      segments.push(current);
      current = [];
    }
    current.push(sample);
  }
  if (current.length > 0) segments.push(current);
  return segments;
}

export interface SeriesStats {
  min: number;
  max: number;
  avg: number;
  // Cuándo se dieron la mínima y la máxima
  minAt: number;
  maxAt: number;
  count: number;
}

export function seriesStats(samples: Sample[]): SeriesStats | null {
  if (samples.length === 0) return null;
  let min = samples[0];
  let max = samples[0];
  let sum = 0;
  for (const s of samples) {
    if (s.min < min.min) min = s;
    if (s.max > max.max) max = s;
    sum += s.avg;
  }
  return { min: min.min, max: max.max, avg: sum / samples.length, minAt: min.t, maxAt: max.t, count: samples.length };
}

// El tramo más cercano a ese momento, si está a menos de maxDistanceMs
export function nearestSample(samples: Sample[], t: number, maxDistanceMs: number): Sample | null {
  let best: Sample | null = null;
  let bestDistance = Infinity;
  for (const s of samples) {
    const distance = Math.abs(s.t - t);
    if (distance < bestDistance) {
      best = s;
      bestDistance = distance;
    }
  }
  return best && bestDistance <= maxDistanceMs ? best : null;
}

// Fracción de la ventana con datos (0 a 1), para avisar si falta mucho
export function coverage(samples: Sample[], window: TimeWindow, bucketMs: number): number {
  const buckets = Math.max(1, Math.round((window.to - window.from) / bucketMs));
  return Math.min(1, samples.length / buckets);
}

// ── Riegos ──────────────────────────────────────────────────────────────────

export type IrrigationSource = 'manual' | 'schedule';
export type IrrigationMode = 'pulse' | 'direct';
export type IrrigationEnd = 'ok' | 'stopped' | 'interrupted' | 'guard' | 'restart';

export interface IrrigationEvent {
  // Para usar de clave: número del evento en la placa + hora de inicio
  id: string;
  seq: number;
  // Inicio y fin, en ms
  start: number;
  end: number;
  // La placa no tenía la hora: el inicio se calculó con la de llegada
  approximate: boolean;
  mode: IrrigationMode;
  source: IrrigationSource;
  // Segundos pedidos (0 si abrieron la salida sin tiempo de corte) y regados
  planned: number;
  elapsed: number;
  // Ajustes del canal en ese momento
  lph: number;
  drippers: number;
  // mL estimados: por planta (por gotero) y entre todos los goteros
  ml: number;
  totalMl: number;
  // mL por planta que se habían pedido (0 si no había tiempo de corte)
  plannedMl: number;
  result: IrrigationEnd;
  // Regó todo lo pedido (o abrieron y cerraron la salida a mano)
  complete: boolean;
}

const ENDS: IrrigationEnd[] = ['ok', 'stopped', 'interrupted', 'guard', 'restart'];

function toEvent(point: RawPoint): IrrigationEvent | null {
  const y = point?.y as Record<string, unknown> | null | undefined;
  if (!y || typeof y !== 'object' || !isNumber(point.x)) return null;
  const seq = y.seq;
  const elapsed = y.elapsed;
  // seq 0 no lo usa la placa: son los eventos de prueba del servidor
  if (!isNumber(seq) || seq < 1 || !isNumber(elapsed) || elapsed < 0) return null;
  const result = ENDS.includes(y.result as IrrigationEnd) ? (y.result as IrrigationEnd) : null;
  if (!result) return null;

  const lph = isNumber(y.lph) && y.lph > 0 ? y.lph : 0;
  const drippers = isNumber(y.drippers) && y.drippers >= 1 ? Math.round(y.drippers) : 1;
  const planned = isNumber(y.planned) && y.planned > 0 ? y.planned : 0;
  const ml = isNumber(y.ml) && y.ml >= 0 ? y.ml : (elapsed * lph) / 3.6;
  const mode: IrrigationMode = y.mode === 'direct' ? 'direct' : 'pulse';

  // La hora de la placa manda. Si no la tenía (o vino del futuro), se calcula
  // con la hora en que llegó el aviso, que sale al terminar el riego.
  const at = isNumber(y.at) && y.at > 0 ? y.at * 1000 : 0;
  const approximate = at === 0 || at > point.x + 5 * MINUTE;
  const start = approximate ? point.x - elapsed * 1000 : at;

  return {
    id: `${seq}:${approximate ? `x${planned}:${elapsed}` : at / 1000}`,
    seq,
    start,
    end: start + elapsed * 1000,
    approximate,
    mode,
    source: y.source === 'schedule' ? 'schedule' : 'manual',
    planned,
    elapsed,
    lph,
    drippers,
    ml,
    totalMl: ml * drippers,
    plannedMl: (planned * lph) / 3.6,
    result,
    complete: result === 'ok',
  };
}

// De los puntos del historial a la lista de riegos, del más viejo al más
// nuevo. La placa manda cada riego dos veces (y de nuevo si se reinicia antes
// de terminar de mandarlo): los repetidos se descartan, quedándose con la
// primera llegada.
export function parseIrrigationEvents(points: RawPoint[]): IrrigationEvent[] {
  const ordered = [...(points ?? [])].filter((p) => isNumber(p?.x)).sort((a, b) => a.x - b.x);
  const seen = new Map<string, IrrigationEvent>();
  for (const point of ordered) {
    const event = toEvent(point);
    if (event && !seen.has(event.id)) seen.set(event.id, event);
  }
  return [...seen.values()].sort((a, b) => a.start - b.start || a.seq - b.seq);
}

export const eventsInWindow = (events: IrrigationEvent[], window: TimeWindow) =>
  events.filter((e) => e.start >= window.from && e.start <= window.to);

export interface IrrigationTotals {
  count: number;
  manual: number;
  scheduled: number;
  // Cortados antes de tiempo (por una orden, un reinicio...)
  incomplete: number;
  mlPerPlant: number;
  totalMl: number;
  seconds: number;
}

export function irrigationTotals(events: IrrigationEvent[]): IrrigationTotals {
  const totals: IrrigationTotals = { count: 0, manual: 0, scheduled: 0, incomplete: 0, mlPerPlant: 0, totalMl: 0, seconds: 0 };
  for (const e of events) {
    totals.count++;
    if (e.source === 'schedule') totals.scheduled++;
    else totals.manual++;
    if (!e.complete) totals.incomplete++;
    totals.mlPerPlant += e.ml;
    totals.totalMl += e.totalMl;
    totals.seconds += e.elapsed;
  }
  return totals;
}

export interface DayTotal {
  // Medianoche (hora local) de ese día, en ms
  day: number;
  count: number;
  // mL por planta, según quién pidió el riego
  manualMl: number;
  scheduledMl: number;
}

const startOfDay = (ms: number) => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

// Riego de cada día (hora local), sólo los días con riegos
export function dailyTotals(events: IrrigationEvent[]): DayTotal[] {
  const days = new Map<number, DayTotal>();
  for (const e of events) {
    const day = startOfDay(e.start);
    const total = days.get(day) ?? { day, count: 0, manualMl: 0, scheduledMl: 0 };
    total.count++;
    if (e.source === 'schedule') total.scheduledMl += e.ml;
    else total.manualMl += e.ml;
    days.set(day, total);
  }
  return [...days.values()].sort((a, b) => a.day - b.day);
}

// ¿El firmware de la placa anota los riegos? (1.5.0 en adelante)
export function recordsIrrigation(firmware: unknown): boolean {
  if (typeof firmware !== 'string') return false;
  const match = /^(\d+)\.(\d+)/.exec(firmware.trim());
  if (!match) return false;
  const major = Number(match[1]);
  return major > 1 || (major === 1 && Number(match[2]) >= 5);
}
