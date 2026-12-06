// Historial: series de sensores y registro de riegos.  npm test
process.env.TZ = 'America/Argentina/Buenos_Aires';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RANGES, coverage, dailyTotals, eventsInWindow, irrigationTotals, mergeSeries, nearestSample, parseIrrigationEvents,
  parseRange, recordsIrrigation, seriesStats, splitSegments, windowFor,
} from '../src/lib/history-core.ts';

const MIN = 60_000;
const HOUR = 60 * MIN;

test('el período sale de la dirección; lo que no se entiende es 24 h', () => {
  assert.equal(parseRange('7d'), '7d');
  assert.equal(parseRange('30d'), '30d');
  assert.equal(parseRange('24h'), '24h');
  assert.equal(parseRange('1y'), '24h');
  assert.equal(parseRange(null), '24h');
});

test('la ventana termina en el próximo borde de tramo y abarca el período entero', () => {
  const now = Date.UTC(2026, 11, 6, 14, 37, 20);
  const day = windowFor(RANGES['24h'], now);
  assert.equal(day.to, Date.UTC(2026, 11, 6, 14, 40, 0));
  assert.equal(day.to - day.from, 24 * HOUR);
  const month = windowFor(RANGES['30d'], now);
  assert.equal(month.to, Date.UTC(2026, 11, 6, 18, 0, 0));
  assert.equal(month.to - month.from, 30 * 24 * HOUR);
  // Justo en un borde no agrega un tramo de más
  assert.equal(windowFor(RANGES['7d'], Date.UTC(2026, 11, 6, 14, 0, 0)).to, Date.UTC(2026, 11, 6, 14, 0, 0));
});

test('junta promedio, mínima y máxima por tramo, ordenado y centrado', () => {
  const avg = [{ x: 2 * HOUR, y: 25 }, { x: HOUR, y: 24 }, { x: 3 * HOUR, y: null }, { x: 4 * HOUR, y: 'x' }];
  const min = [{ x: HOUR, y: 23.5 }, { x: 2 * HOUR, y: 24.2 }];
  const max = [{ x: HOUR, y: 24.9 }];
  const series = mergeSeries(avg, min, max, HOUR);
  assert.deepEqual(series, [
    { t: 1.5 * HOUR, avg: 24, min: 23.5, max: 24.9 },
    { t: 2.5 * HOUR, avg: 25, min: 24.2, max: 25 },   // sin máxima: vale el promedio
  ]);
  assert.deepEqual(mergeSeries([], [], [], HOUR), []);
  assert.deepEqual(mergeSeries(undefined, undefined, undefined, HOUR), []);
});

test('la mínima y la máxima nunca dejan afuera al promedio', () => {
  const [s] = mergeSeries([{ x: 0, y: 20 }], [{ x: 0, y: 21 }], [{ x: 0, y: 19 }], HOUR);
  assert.equal(s.min, 20);
  assert.equal(s.max, 20);
});

test('corta la línea donde la placa no reportó', () => {
  const at = (h) => ({ t: h * HOUR, avg: 1, min: 1, max: 1 });
  const segments = splitSegments([at(1), at(2), at(3), at(6), at(7), at(12)], HOUR);
  assert.deepEqual(segments.map((s) => s.map((p) => p.t / HOUR)), [[1, 2, 3], [6, 7], [12]]);
  assert.deepEqual(splitSegments([], HOUR), []);
  // Un tramo de corrimiento no es un hueco
  assert.equal(splitSegments([at(1), at(2.4)], HOUR).length, 1);
});

test('mínima, máxima y promedio del período, con cuándo fueron', () => {
  const stats = seriesStats([
    { t: 10, avg: 24, min: 23, max: 25 },
    { t: 20, avg: 26, min: 25.5, max: 28.1 },
    { t: 30, avg: 22, min: 19.4, max: 23 },
  ]);
  assert.equal(stats.min, 19.4);
  assert.equal(stats.minAt, 30);
  assert.equal(stats.max, 28.1);
  assert.equal(stats.maxAt, 20);
  assert.equal(stats.avg, 24);
  assert.equal(stats.count, 3);
  assert.equal(seriesStats([]), null);
});

test('el tramo más cercano al cursor, si no cae en un hueco', () => {
  const samples = [10, 20, 30, 80].map((t) => ({ t, avg: t, min: t, max: t }));
  assert.equal(nearestSample(samples, 22, 6).t, 20);
  assert.equal(nearestSample(samples, 26, 6).t, 30);
  assert.equal(nearestSample(samples, 55, 6), null);
  assert.equal(nearestSample([], 55, 6), null);
});

test('cuánto del período tiene datos', () => {
  const window = { from: 0, to: 10 * HOUR };
  const some = Array.from({ length: 4 }, (_, i) => ({ t: i * HOUR, avg: 1, min: 1, max: 1 }));
  assert.equal(coverage(some, window, HOUR), 0.4);
  assert.equal(coverage([], window, HOUR), 0);
});

// ── Riegos ──

const AT = Date.UTC(2026, 11, 6, 14, 30, 0) / 1000;
const event = (over = {}) => ({
  seq: 12, at: AT, mode: 'pulse', source: 'manual', planned: 225, elapsed: 225, ml: 250, lph: 4, drippers: 6, result: 'ok', ...over,
});
const point = (y, x = (AT + 230) * 1000) => ({ x, y });

test('un riego del registro: cuándo, cuánto y de dónde salió', () => {
  const [e] = parseIrrigationEvents([point(event())]);
  assert.equal(e.seq, 12);
  assert.equal(e.start, AT * 1000);
  assert.equal(e.end, (AT + 225) * 1000);
  assert.equal(e.approximate, false);
  assert.equal(e.mode, 'pulse');
  assert.equal(e.source, 'manual');
  assert.equal(e.ml, 250);
  assert.equal(e.totalMl, 1500);          // 6 goteros
  assert.equal(e.plannedMl, 250);
  assert.equal(e.complete, true);
});

test('la placa manda cada riego dos veces: se cuenta una sola', () => {
  const first = point(event());
  const again = point(event(), (AT + 530) * 1000);
  const other = point(event({ seq: 13, at: AT + 3600 }), (AT + 3830) * 1000);
  const events = parseIrrigationEvents([again, other, first]);
  assert.deepEqual(events.map((e) => e.seq), [12, 13]);
});

test('el mismo número con otra hora es otro riego (placa regrabada)', () => {
  const events = parseIrrigationEvents([point(event({ seq: 1 })), point(event({ seq: 1, at: AT + 86400 }), (AT + 86700) * 1000)]);
  assert.equal(events.length, 2);
});

test('los eventos de prueba del servidor (seq 0) y los rotos no cuentan', () => {
  const bad = [
    point(event({ seq: 0 })),
    point(event({ seq: 'x' })),
    point(event({ result: 'none' })),
    point(event({ elapsed: -1 })),
    point(null),
    point('texto'),
    { x: 'ayer', y: event() },
  ];
  assert.deepEqual(parseIrrigationEvents(bad), []);
  assert.deepEqual(parseIrrigationEvents(undefined), []);
});

test('sin hora en la placa, el inicio se calcula con la hora de llegada', () => {
  const arrival = (AT + 100) * 1000;
  const [e] = parseIrrigationEvents([point(event({ at: undefined, elapsed: 90, planned: 90 }), arrival)]);
  assert.equal(e.approximate, true);
  assert.equal(e.start, arrival - 90_000);
  // Y con la hora de la placa en el futuro (reloj mal puesto), también
  const [f] = parseIrrigationEvents([point(event({ at: AT + 7200 }), arrival)]);
  assert.equal(f.approximate, true);
  assert.equal(f.start, arrival - 225_000);
  // Los dos envíos del mismo riego sin hora siguen siendo uno
  const twice = parseIrrigationEvents([
    point(event({ at: undefined }), arrival), point(event({ at: undefined }), arrival + 300_000),
  ]);
  assert.equal(twice.length, 1);
  assert.equal(twice[0].start, arrival - 225_000);   // vale la primera llegada
});

test('riego cortado: lo que regó y lo que se había pedido', () => {
  const [e] = parseIrrigationEvents([point(event({ elapsed: 60, ml: 66.7, result: 'stopped' }))]);
  assert.equal(e.complete, false);
  assert.equal(e.result, 'stopped');
  assert.equal(e.ml, 66.7);
  assert.equal(e.plannedMl, 250);
});

test('salida abierta sin tiempo de corte, por un horario', () => {
  const [e] = parseIrrigationEvents([point(event({ mode: 'direct', source: 'schedule', planned: 0, elapsed: 900, ml: 1000 }))]);
  assert.equal(e.mode, 'direct');
  assert.equal(e.source, 'schedule');
  assert.equal(e.plannedMl, 0);
  assert.equal(e.complete, true);
  assert.equal(e.totalMl, 6000);
});

test('si falta la cantidad se calcula con el caudal; un origen raro es manual', () => {
  const [e] = parseIrrigationEvents([point(event({ ml: undefined, source: 'otro', drippers: 0 }))]);
  assert.equal(e.ml, 250);
  assert.equal(e.source, 'manual');
  assert.equal(e.drippers, 1);
});

test('totales del período', () => {
  const events = parseIrrigationEvents([
    point(event({ seq: 1 })),
    point(event({ seq: 2, at: AT + 3600, source: 'schedule' }), (AT + 3900) * 1000),
    point(event({ seq: 3, at: AT + 7200, elapsed: 60, ml: 66.7, result: 'restart' }), (AT + 7300) * 1000),
  ]);
  const totals = irrigationTotals(events);
  assert.equal(totals.count, 3);
  assert.equal(totals.manual, 2);
  assert.equal(totals.scheduled, 1);
  assert.equal(totals.incomplete, 1);
  assert.equal(Math.round(totals.mlPerPlant * 10) / 10, 566.7);
  assert.equal(Math.round(totals.totalMl), 3400);
  assert.equal(totals.seconds, 510);
  assert.deepEqual(irrigationTotals([]), { count: 0, manual: 0, scheduled: 0, incomplete: 0, mlPerPlant: 0, totalMl: 0, seconds: 0 });
});

test('sólo los riegos que empezaron dentro del período', () => {
  const events = parseIrrigationEvents([point(event({ seq: 1 })), point(event({ seq: 2, at: AT + 86400 }), (AT + 86700) * 1000)]);
  assert.deepEqual(eventsInWindow(events, { from: AT * 1000 - 1000, to: AT * 1000 + 1000 }).map((e) => e.seq), [1]);
});

test('riego por día, en hora local', () => {
  // 02:30 UTC del 7 es todavía el 6 a las 23:30 en Buenos Aires
  const late = Date.UTC(2026, 11, 7, 2, 30, 0) / 1000;
  const events = parseIrrigationEvents([
    point(event({ seq: 1 })),
    point(event({ seq: 2, at: late, source: 'schedule', ml: 100 }), (late + 300) * 1000),
    point(event({ seq: 3, at: late + 3600, ml: 50 }), (late + 3900) * 1000),
  ]);
  const days = dailyTotals(events);
  assert.equal(days.length, 2);
  assert.equal(new Date(days[0].day).getDate(), 6);
  assert.equal(days[0].count, 2);
  assert.equal(days[0].manualMl, 250);
  assert.equal(days[0].scheduledMl, 100);
  assert.equal(days[1].count, 1);
  assert.equal(days[1].manualMl, 50);
});

test('qué firmware anota los riegos', () => {
  assert.equal(recordsIrrigation('1.5.0'), true);
  assert.equal(recordsIrrigation('1.10.2'), true);
  assert.equal(recordsIrrigation('2.0.0'), true);
  assert.equal(recordsIrrigation('1.4.0'), false);
  assert.equal(recordsIrrigation('1.3.4'), false);
  assert.equal(recordsIrrigation(undefined), false);
  assert.equal(recordsIrrigation('null'), false);
});
