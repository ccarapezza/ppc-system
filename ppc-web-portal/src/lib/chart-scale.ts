// Cuentas de los gráficos del historial: escalas, marcas de los ejes y
// trazos. Sin dependencias (ni del navegador ni de otros módulos): se prueba
// con `npm test`.

export type Scale = (value: number) => number;

// Escala lineal de un dominio a un rango de píxeles
export function linear(d0: number, d1: number, r0: number, r1: number): Scale {
  const span = d1 - d0;
  if (span === 0) return () => (r0 + r1) / 2;
  return (value) => r0 + ((value - d0) / span) * (r1 - r0);
}

export interface Axis {
  min: number;
  max: number;
  step: number;
  ticks: number[];
}

const STEPS = [1, 2, 2.5, 5, 10];

// Paso "redondo" (1, 2, 2,5 o 5 por una potencia de 10) para unas `count` marcas
function niceStep(span: number, count: number): number {
  const raw = span / Math.max(1, count);
  const power = Math.pow(10, Math.floor(Math.log10(raw)));
  const fraction = raw / power;
  return (STEPS.find((s) => s >= fraction - 1e-9) ?? 10) * power;
}

// Evita 0,30000000000000004 al sumar pasos
const clean = (value: number, step: number) => {
  const decimals = Math.max(0, Math.ceil(-Math.log10(step)) + 2);
  return Number(value.toFixed(decimals));
};

// Eje que contiene [min, max], con marcas redondas.
// minSpan: lo mínimo que abarca, para que una serie casi plana no parezca una
// montaña. floor/ceil: límites que el eje no cruza (0 para una cantidad, 100
// para un porcentaje).
export function niceAxis(
  min: number, max: number,
  options: { count?: number; minSpan?: number; floor?: number; ceil?: number } = {},
): Axis {
  const { count = 3, minSpan = 0, floor = -Infinity, ceil = Infinity } = options;
  let lo = Math.min(min, max);
  let hi = Math.max(min, max);
  if (hi - lo < minSpan) {
    const middle = (lo + hi) / 2;
    lo = middle - minSpan / 2;
    hi = middle + minSpan / 2;
  }
  if (lo < floor) {
    hi += floor - lo;
    lo = floor;
  }
  if (hi > ceil) {
    lo = Math.max(floor, lo - (hi - ceil));
    hi = ceil;
  }
  if (hi === lo) hi = lo + 1;
  const step = niceStep(hi - lo, count);
  const axisMin = Math.max(floor, clean(Math.floor(lo / step + 1e-9) * step, step));
  const axisMax = Math.min(ceil, clean(Math.ceil(hi / step - 1e-9) * step, step));
  const ticks: number[] = [];
  for (let v = axisMin; v <= axisMax + step * 1e-6; v = clean(v + step, step)) ticks.push(v);
  return { min: axisMin, max: axisMax, step, ticks };
}

export interface Span {
  from: number;
  to: number;
}

// Lo que tiene que abarcar el eje de una tira: de la menor mínima a la mayor
// máxima de sus series. Con `include`, también ese rango de referencia, así
// se ve dónde cae la curva aunque no se salga de él. null si no hay lecturas.
export function valueExtent(
  series: readonly (readonly { min: number; max: number }[])[], include?: Span,
): [number, number] | null {
  let min = Infinity;
  let max = -Infinity;
  for (const samples of series) {
    for (const sample of samples) {
      if (sample.min < min) min = sample.min;
      if (sample.max > max) max = sample.max;
    }
  }
  if (min > max) return null;
  if (include) {
    min = Math.min(min, include.from, include.to);
    max = Math.max(max, include.from, include.to);
  }
  return [min, max];
}

// Decimales que hacen falta para escribir las marcas de ese eje (0,25 -> 2)
export function axisDecimals(step: number): number {
  const text = String(Number(step.toPrecision(6)));
  const dot = text.indexOf('.');
  return dot < 0 ? 0 : Math.min(3, text.length - dot - 1);
}

export interface TimeTick {
  t: number;
  // Empieza un día: la marca lleva la fecha en vez de la hora
  day: boolean;
}

const HOUR = 3_600_000;

// Marcas del eje del tiempo, alineadas con el reloj local: cada `hours` horas
// (o cada `days` días a medianoche). El paso se elige según el ancho.
export function timeTicks(from: number, to: number, maxTicks: number): TimeTick[] {
  const span = to - from;
  const hourSteps = [1, 2, 3, 6, 12];
  const daySteps = [1, 2, 5, 7, 10];
  const wanted = Math.max(2, maxTicks);
  const stepHours = hourSteps.find((h) => span / (h * HOUR) <= wanted);
  const ticks: TimeTick[] = [];
  if (stepHours !== undefined) {
    const start = new Date(from);
    start.setMinutes(0, 0, 0);
    start.setHours(Math.ceil((start.getHours() + (start.getTime() < from ? 1 : 0)) / stepHours) * stepHours);
    for (const d = start; d.getTime() <= to; d.setHours(d.getHours() + stepHours)) {
      if (d.getTime() >= from) ticks.push({ t: d.getTime(), day: d.getHours() === 0 });
    }
    return ticks;
  }
  const stepDays = daySteps.find((n) => span / (n * 24 * HOUR) <= wanted) ?? 10;
  const start = new Date(from);
  start.setHours(0, 0, 0, 0);
  if (start.getTime() < from) start.setDate(start.getDate() + 1);
  // Contando desde el último día hacia atrás, para que "hoy" siempre tenga marca
  const last = new Date(to);
  last.setHours(0, 0, 0, 0);
  for (const d = last; d.getTime() >= start.getTime(); d.setDate(d.getDate() - stepDays)) {
    ticks.unshift({ t: d.getTime(), day: true });
  }
  return ticks;
}

export interface XY {
  x: number;
  y: number;
}

const coordinate = (n: number) => (Math.round(n * 10) / 10).toString();

// Trazo de una línea que pasa por los puntos
export function linePath(points: XY[]): string {
  return points.map((p, i) => `${i === 0 ? 'M' : 'L'}${coordinate(p.x)} ${coordinate(p.y)}`).join('');
}

// Contorno cerrado entre dos líneas (la franja de mínima a máxima)
export function bandPath(upper: XY[], lower: XY[]): string {
  if (upper.length === 0 || upper.length !== lower.length) return '';
  const back = [...lower].reverse();
  return `${linePath(upper)}${back.map((p) => `L${coordinate(p.x)} ${coordinate(p.y)}`).join('')}Z`;
}

// Barra con la punta redondeada y la base recta, apoyada en `baseY`
export function barPath(x: number, width: number, topY: number, baseY: number, radius: number): string {
  const height = baseY - topY;
  if (height <= 0 || width <= 0) return '';
  const r = Math.min(radius, width / 2, height);
  const left = coordinate(x);
  const right = coordinate(x + width);
  const top = coordinate(topY);
  const base = coordinate(baseY);
  return `M${left} ${base}V${coordinate(topY + r)}Q${left} ${top} ${coordinate(x + r)} ${top}` +
    `H${coordinate(x + width - r)}Q${right} ${top} ${right} ${coordinate(topY + r)}V${base}Z`;
}
