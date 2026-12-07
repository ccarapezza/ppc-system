// Escalas y trazos de los gráficos.  npm test
process.env.TZ = 'America/Argentina/Buenos_Aires';
import test from 'node:test';
import assert from 'node:assert/strict';
import { axisDecimals, bandPath, barPath, linePath, linear, niceAxis, timeTicks, valueExtent } from '../src/lib/chart-scale.ts';

const HOUR = 3_600_000;

test('escala lineal, también al revés (el eje vertical crece hacia arriba)', () => {
  const y = linear(20, 30, 100, 0);
  assert.equal(y(20), 100);
  assert.equal(y(25), 50);
  assert.equal(y(30), 0);
  assert.equal(linear(5, 5, 0, 80)(5), 40);     // sin rango: al medio
});

test('eje de temperatura: marcas redondas que contienen los datos', () => {
  const axis = niceAxis(21.4, 27.8, { count: 3, minSpan: 4 });
  assert.deepEqual(axis.ticks, [20, 22.5, 25, 27.5, 30].filter((t) => axis.ticks.includes(t)));
  assert.ok(axis.min <= 21.4 && axis.max >= 27.8);
  assert.ok(axis.ticks.length >= 3 && axis.ticks.length <= 6);
  assert.equal(axis.ticks[0], axis.min);
  assert.equal(axis.ticks.at(-1), axis.max);
});

test('una serie casi plana no se estira: el eje abarca al menos minSpan', () => {
  const axis = niceAxis(24.9, 25.1, { count: 3, minSpan: 4 });
  assert.ok(axis.max - axis.min >= 4);
  assert.ok(axis.min <= 24.9 && axis.max >= 25.1);
});

test('la humedad no pasa de 100 ni baja de 0', () => {
  const high = niceAxis(92, 99.5, { count: 3, minSpan: 20, floor: 0, ceil: 100 });
  assert.equal(high.max, 100);
  assert.ok(high.min >= 0 && high.min <= 92);
  const low = niceAxis(1, 6, { count: 3, minSpan: 20, floor: 0, ceil: 100 });
  assert.equal(low.min, 0);
  assert.ok(low.max >= 20);
});

test('las cantidades arrancan en cero', () => {
  const axis = niceAxis(0, 266.7, { count: 3, floor: 0 });
  assert.equal(axis.min, 0);
  assert.ok(axis.max >= 266.7);
  assert.deepEqual(axis.ticks, [0, 100, 200, 300]);
  const empty = niceAxis(0, 0, { count: 3, floor: 0 });
  assert.equal(empty.min, 0);
  assert.ok(empty.max > 0);
});

test('sin restos de coma flotante en las marcas', () => {
  const axis = niceAxis(0.82, 1.47, { count: 3, minSpan: 0.4, floor: 0 });
  for (const t of axis.ticks) assert.equal(t, Number(t.toFixed(3)));
  assert.equal(axisDecimals(0.25), 2);
  assert.equal(axisDecimals(0.5), 1);
  assert.equal(axisDecimals(2.5), 1);
  assert.equal(axisDecimals(5), 0);
  assert.equal(axisDecimals(100), 0);
});

test('el eje abarca el rango de referencia aunque la curva no salga de él', () => {
  const range = { from: 0.4, to: 1.6 };
  const inside = valueExtent([[{ min: 0.9, max: 1.0 }, { min: 0.95, max: 1.1 }]], range);
  assert.deepEqual(inside, [0.4, 1.6]);
  const axis = niceAxis(inside[0], inside[1], { count: 3, minSpan: 0.4, floor: 0 });
  assert.ok(axis.min <= 0.4 && axis.max >= 1.6);
  assert.deepEqual(axis.ticks, [0, 0.5, 1, 1.5, 2]);
  // Si la curva se sale, manda la curva
  assert.deepEqual(valueExtent([[{ min: 0.2, max: 2.3 }]], range), [0.2, 2.3]);
  assert.deepEqual(valueExtent([[{ min: 0.9, max: 1.9 }]], range), [0.4, 1.9]);
  // Sin referencia, sólo los datos, entre todas las series
  assert.deepEqual(valueExtent([[{ min: 21, max: 24 }], [], [{ min: 19.5, max: 22 }]]), [19.5, 24]);
  // Sin lecturas no hay eje, ni siquiera con referencia
  assert.equal(valueExtent([[], []], range), null);
  assert.equal(valueExtent([]), null);
});

test('marcas del tiempo en 24 horas: horas redondas del reloj local', () => {
  const to = new Date(2026, 11, 6, 11, 40).getTime();
  const ticks = timeTicks(to - 24 * HOUR, to, 5);
  assert.ok(ticks.length >= 3 && ticks.length <= 5);
  for (const tick of ticks) {
    const d = new Date(tick.t);
    assert.equal(d.getMinutes(), 0);
    assert.equal(d.getHours() % 6, 0);
    assert.equal(tick.day, d.getHours() === 0);
    assert.ok(tick.t >= to - 24 * HOUR && tick.t <= to);
  }
  assert.ok(ticks.some((t) => t.day));          // la medianoche está marcada
});

test('marcas del tiempo en 7 y 30 días: a medianoche, y hoy siempre está', () => {
  const to = new Date(2026, 11, 6, 12, 0).getTime();
  const today = new Date(2026, 11, 6).getTime();
  const week = timeTicks(to - 7 * 24 * HOUR, to, 7);
  assert.equal(week.length, 7);
  assert.equal(week.at(-1).t, today);
  assert.ok(week.every((t) => t.day && new Date(t.t).getHours() === 0));
  const month = timeTicks(to - 30 * 24 * HOUR, to, 6);
  assert.ok(month.length >= 4 && month.length <= 7);
  assert.equal(month.at(-1).t, today);
  const gaps = new Set(month.slice(1).map((t, i) => Math.round((t.t - month[i].t) / (24 * HOUR))));
  assert.equal(gaps.size, 1);                   // parejas
  // En un celular angosto, menos marcas
  assert.ok(timeTicks(to - 7 * 24 * HOUR, to, 4).length <= 4);
});

test('trazos: línea, franja y barra', () => {
  assert.equal(linePath([{ x: 0, y: 10 }, { x: 5.26, y: 7.04 }, { x: 10, y: 0 }]), 'M0 10L5.3 7L10 0');
  assert.equal(linePath([]), '');
  assert.equal(
    bandPath([{ x: 0, y: 2 }, { x: 10, y: 3 }], [{ x: 0, y: 8 }, { x: 10, y: 9 }]),
    'M0 2L10 3L10 9L0 8Z',
  );
  assert.equal(bandPath([], []), '');
  // Punta redondeada, base recta
  assert.equal(barPath(10, 8, 20, 100, 4), 'M10 100V24Q10 20 14 20H14Q18 20 18 24V100Z');
  // Una barra muy baja no se redondea más de lo que mide
  assert.match(barPath(10, 8, 98, 100, 4), /^M10 100V100Q10 98 12 98H16Q18 98 18 100V100Z$/);
  assert.equal(barPath(10, 8, 100, 100, 4), '');
});
