// Textos de fechas y horas del historial, siempre con el reloj del navegador.
import type { RangeSpec } from '@/lib/history-core';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const time = new Intl.DateTimeFormat('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
const weekday = new Intl.DateTimeFormat('es-AR', { weekday: 'short' });
const month = new Intl.DateTimeFormat('es-AR', { month: 'short' });

// Algunos navegadores escriben "sáb." y otros "sáb"
const plain = (text: string) => text.replace(/\./g, '');

// "14:35"
export const clock = (ms: number) => time.format(ms);

// "sáb 5"
export const weekdayDay = (ms: number) => `${plain(weekday.format(ms))} ${new Date(ms).getDate()}`;

// "5 dic"
export const dayMonth = (ms: number) => `${new Date(ms).getDate()} ${plain(month.format(ms))}`;

const startOfDay = (ms: number) => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

// "hoy", "ayer" o "sáb 5 dic"
export function dayName(ms: number, nowMs = Date.now()): string {
  const days = Math.round((startOfDay(nowMs) - startOfDay(ms)) / DAY);
  if (days === 0) return 'hoy';
  if (days === 1) return 'ayer';
  return `${plain(weekday.format(ms))} ${dayMonth(ms)}`;
}

// "hoy 14:35", "sáb 5 dic 14:35"
export const dayAndClock = (ms: number, nowMs = Date.now()) => `${dayName(ms, nowMs)} ${clock(ms)}`;

const hourOf = (ms: number) => new Date(ms).getHours();

// El tramo que resume un punto del gráfico (t es su centro), entero:
// "hoy 14:35", "sáb 5 dic, de 14 a 15 h"
export function bucketName(t: number, range: RangeSpec, nowMs = Date.now()): string {
  const start = t - range.bucketMs / 2;
  if (range.bucketMs < HOUR) return dayAndClock(start, nowMs);
  return `${dayName(start, nowMs)}, de ${hourOf(start)} a ${hourOf(start + range.bucketMs)} h`;
}

// Lo mismo, corto, para la etiqueta que acompaña al cursor
export function bucketTag(t: number, range: RangeSpec): string {
  const start = t - range.bucketMs / 2;
  if (range.bucketMs < HOUR) return clock(start);
  if (range.ms <= 7 * DAY) return `${plain(weekday.format(start))} ${hourOf(start)} h`;
  return `${dayMonth(start)} ${hourOf(start)} h`;
}

// Marca del eje del tiempo: la hora, o el día si la marca cae a medianoche
export function tickLabel(t: number, day: boolean, range: RangeSpec): string {
  if (!day) return clock(t);
  return range.ms <= 7 * DAY ? weekdayDay(t) : dayMonth(t);
}
