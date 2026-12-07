'use client';

// Tira de un sensor: una línea por serie con el promedio de cada tramo, y una
// franja clara de la mínima a la máxima. La línea se corta donde no hay datos.
import { useMemo, useState } from 'react';
import { axisDecimals, bandPath, linePath, niceAxis, valueExtent, type Axis, type Span } from '@/lib/chart-scale';
import {
  nearestSample, seriesStats, splitSegments,
  type RangeSpec, type Sample, type TimeWindow,
} from '@/lib/history-core';
import { number } from '@/components/modules/Panel';
import { ChartFrame, type CursorControls } from './ChartFrame';
import { bucketName } from './format';

export interface LineSeries {
  key: string;
  label: string;
  // Color de la serie (el de la entidad, no el del orden)
  color: string;
  samples: Sample[];
}

interface LineChartProps {
  title: string;
  unit: string;
  // Decimales con que se lee el valor
  digits: number;
  series: LineSeries[];
  window: TimeWindow;
  range: RangeSpec;
  // Límites del eje: ver niceAxis
  axis?: { minSpan?: number; floor?: number; ceil?: number };
  // Rango de referencia: se marca de fondo y el eje siempre lo abarca
  reference?: Span & { label: string };
  height?: number;
  cursor: CursorControls;
}

const EMPTY_AXIS: Axis = { min: 0, max: 1, step: 1, ticks: [] };
// Los límites de un rango se escriben sin ceros de más: 0,4 y no 0,40
const plain = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 3 });

export const Swatch = ({ color }: { color: string }) => (
  <span aria-hidden className="inline-block size-2.5 shrink-0 translate-y-px rounded-[2px]" style={{ background: color }} />
);

export function LineChart({
  title, unit, digits, series, window, range, axis: axisOptions, reference, height = 132, cursor,
}: LineChartProps) {
  const [tableOpen, setTableOpen] = useState(false);
  const value = number(digits);
  const several = series.length > 1;

  const hasData = series.some((s) => s.samples.length > 0);
  const { minSpan, floor, ceil } = axisOptions ?? {};
  const referenceFrom = reference?.from;
  const referenceTo = reference?.to;
  const axis = useMemo(() => {
    const include = referenceFrom !== undefined && referenceTo !== undefined
      ? { from: referenceFrom, to: referenceTo } : undefined;
    const extent = valueExtent(series.map((s) => s.samples), include);
    return extent ? niceAxis(extent[0], extent[1], { count: 3, minSpan, floor, ceil }) : EMPTY_AXIS;
  }, [series, minSpan, floor, ceil, referenceFrom, referenceTo]);
  const axisFormat = number(axisDecimals(axis.step));

  const segments = useMemo(
    () => series.map((s) => splitSegments(s.samples, range.bucketMs)),
    [series, range.bucketMs],
  );
  const stats = useMemo(() => series.map((s) => seriesStats(s.samples)), [series]);

  // Lo que marca el cursor en cada serie (o lo último, si nadie señala)
  const reading = series.map((s) =>
    cursor.t === null ? null : nearestSample(s.samples, cursor.t, range.bucketMs * 0.51));

  return (
    <section className="py-5" aria-label={title}>
      {/* Con varias series, en el celular la lectura va en su propio renglón: así
          el gráfico no se mueve bajo el dedo cuando los valores cambian de ancho */}
      <div className={several
        ? 'space-y-1 sm:flex sm:items-baseline sm:justify-between sm:gap-x-4 sm:space-y-0'
        : 'flex items-baseline justify-between gap-x-4'}
      >
        <h3 className="text-[17px] font-semibold">{title}</h3>
        <ul className="flex min-h-[26px] items-baseline gap-x-4 whitespace-nowrap">
          {series.map((s, i) => (
            <li key={s.key} className="flex items-baseline gap-1.5">
              {several && (
                <>
                  <Swatch color={s.color} />
                  <span className="text-[12px] text-ink-soft sm:text-[13px]">{s.label}</span>
                </>
              )}
              <span className="text-[15px] font-semibold tabular-nums sm:text-[17px]">
                {reading[i] ? value.format(reading[i].avg) : '—'}
              </span>
              <span className="text-[12px] text-ink-soft">{unit}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="mt-1">
        <ChartFrame
          window={window} range={range} axis={axis} height={height} unit={unit}
          formatY={(v) => axisFormat.format(v)} cursor={cursor}
          label={`${title}, ${range.label.toLowerCase()}`}
          empty={hasData ? undefined : 'Sin lecturas en este período'}
        >
          {({ x, y, left, right }) => (
            <>
              {reference && hasData && (
                <ReferenceBand reference={reference} y={y} left={left} right={right} />
              )}
              {series.map((s, i) => segments[i].map((segment) => {
                const upper = segment.map((p) => ({ x: x(p.t), y: y(p.max) }));
                const lower = segment.map((p) => ({ x: x(p.t), y: y(p.min) }));
                return <path key={`${s.key}-band-${segment[0].t}`} d={bandPath(upper, lower)} fill={s.color} opacity={0.14} />;
              }))}
              {series.map((s, i) => segments[i].map((segment) => (
                segment.length === 1 ? (
                  <circle key={`${s.key}-${segment[0].t}`} cx={x(segment[0].t)} cy={y(segment[0].avg)} r={1.5} fill={s.color} />
                ) : (
                  <path
                    key={`${s.key}-${segment[0].t}`}
                    d={linePath(segment.map((p) => ({ x: x(p.t), y: y(p.avg) })))}
                    fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round"
                  />
                )
              )))}
              {cursor.active && series.map((s, i) => {
                const point = reading[i];
                return point && (
                  <circle key={s.key} cx={x(point.t)} cy={y(point.avg)} r={4.5} fill={s.color} stroke="#fff" strokeWidth={2} />
                );
              })}
            </>
          )}
        </ChartFrame>
      </div>

      {hasData && (
        <div className="mt-2 space-y-0.5 pl-10 text-[13px] text-ink-soft">
          {series.map((s, i) => {
            const stat = stats[i];
            return stat && (
              <p key={s.key} className="flex flex-wrap items-baseline gap-x-3">
                {several && <span className="flex items-baseline gap-1.5"><Swatch color={s.color} />{s.label}</span>}
                <span>mín <b className="font-semibold tabular-nums text-ink">{value.format(stat.min)}</b></span>
                <span>prom <b className="font-semibold tabular-nums text-ink">{value.format(stat.avg)}</b></span>
                <span>máx <b className="font-semibold tabular-nums text-ink">{value.format(stat.max)}</b> {unit}</span>
              </p>
            );
          })}
          {reference && (
            <p className="flex items-center gap-1.5" data-reference-legend>
              <span aria-hidden className="inline-block h-2.5 w-4 shrink-0 border-y border-dashed border-ink/45 bg-ink/[0.06]" />
              <span>
                {reference.label}: de <b className="font-semibold tabular-nums text-ink">{plain.format(reference.from)}</b> a{' '}
                <b className="font-semibold tabular-nums text-ink">{plain.format(reference.to)}</b> {unit}
              </span>
            </p>
          )}
        </div>
      )}

      {hasData && (
        <details className="mt-2 pl-10 text-[13px]" onToggle={(e) => setTableOpen(e.currentTarget.open)}>
          <summary className="w-fit cursor-pointer text-ink-soft underline-offset-2 hover:text-ink hover:underline">
            Ver los datos en una tabla
          </summary>
          {tableOpen && <DataTable series={series} unit={unit} digits={digits} range={range} />}
        </details>
      )}
    </section>
  );
}

// El rango de referencia, de fondo: gris, sin color, para que el color quede
// para la serie. Los dos límites llevan su valor al borde derecho, por fuera
// del rango (adentro es donde suele andar la curva).
function ReferenceBand({ reference, y, left, right }: {
  reference: Span; y: (value: number) => number; left: number; right: number;
}) {
  const top = y(reference.to);
  const bottom = y(reference.from);
  const limits = [
    { value: reference.to, py: Math.round(top) + 0.5, dy: -4 },
    { value: reference.from, py: Math.round(bottom) + 0.5, dy: 11 },
  ];
  return (
    <g data-reference>
      <rect x={left} y={top} width={right - left} height={Math.max(0, bottom - top)} className="fill-ink/[0.06]" />
      {limits.map(({ value, py, dy }) => (
        <g key={value}>
          <line x1={left} x2={right} y1={py} y2={py} strokeDasharray="3 3" className="stroke-ink/45" />
          <text
            x={right - 3} y={py + dy} textAnchor="end"
            className="fill-ink-soft stroke-paper [paint-order:stroke] [stroke-linejoin:round] [stroke-width:3px]"
          >
            {plain.format(value)}
          </text>
        </g>
      ))}
    </g>
  );
}

function DataTable({ series, unit, digits, range }: { series: LineSeries[]; unit: string; digits: number; range: RangeSpec }) {
  const value = number(digits);
  const rows = useMemo(() => {
    const byTime = new Map<number, (Sample | undefined)[]>();
    series.forEach((s, i) => {
      for (const sample of s.samples) {
        const row = byTime.get(sample.t) ?? new Array<Sample | undefined>(series.length).fill(undefined);
        row[i] = sample;
        byTime.set(sample.t, row);
      }
    });
    return [...byTime.entries()].sort((a, b) => b[0] - a[0]);
  }, [series]);
  const now = Date.now();

  return (
    <div className="mt-2 max-h-64 overflow-y-auto rounded-lg border border-line">
      <table className="w-full border-collapse text-left tabular-nums">
        <thead className="sticky top-0 bg-mist text-ink-soft">
          <tr>
            <th scope="col" className="px-3 py-1.5 font-medium">Cuándo</th>
            {series.map((s) => (
              <th key={s.key} scope="col" className="px-3 py-1.5 text-right font-medium">
                {series.length > 1 ? `${s.label} (${unit})` : `Promedio (${unit})`}
              </th>
            ))}
            {series.length === 1 && (
              <>
                <th scope="col" className="px-3 py-1.5 text-right font-medium">Mínima</th>
                <th scope="col" className="px-3 py-1.5 text-right font-medium">Máxima</th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map(([t, samples]) => (
            <tr key={t} className="border-t border-line">
              <th scope="row" className="px-3 py-1 font-normal">{bucketName(t, range, now)}</th>
              {samples.map((sample, i) => (
                <td key={series[i].key} className="px-3 py-1 text-right">{sample ? value.format(sample.avg) : '—'}</td>
              ))}
              {series.length === 1 && (
                <>
                  <td className="px-3 py-1 text-right">{samples[0] ? value.format(samples[0].min) : '—'}</td>
                  <td className="px-3 py-1 text-right">{samples[0] ? value.format(samples[0].max) : '—'}</td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
