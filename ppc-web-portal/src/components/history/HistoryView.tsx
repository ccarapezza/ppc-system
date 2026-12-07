'use client';

// Historial de una placa: una tira por cada cosa que mide, todas sobre el
// mismo eje del tiempo, como el papel de un registrador. Un solo cursor las
// cruza a todas: señalar una hora en cualquier tira muestra qué pasaba en las
// demás.
import { useMemo, useState } from 'react';
import type { DeviceInfo } from '@/types/mqtt';
import { useHistory } from '@/hooks/useHistory';
import type { SensorKey } from '@/lib/history';
import { recordsIrrigation, splitSegments, type RangeKey, type Sample } from '@/lib/history-core';
import { VPD_ACCEPTABLE } from '@/lib/vpd';
import type { CursorControls } from './ChartFrame';
import { IrrigationList } from './IrrigationList';
import { IrrigationTimeline } from './IrrigationTimeline';
import { LineChart, type LineSeries } from './LineChart';
import { RangeTabs } from './RangeTabs';
import { bucketName, bucketTag } from './format';

// Color de cada serie: sigue a lo que mide, no al orden en que aparece
const COBALT = 'var(--color-cobalt)';
const COPPER = 'var(--color-copper)';
const VPD_REFERENCE = { ...VPD_ACCEPTABLE, label: 'Rango aceptable' };

interface HistoryViewProps {
  assetId: string;
  info: DeviceInfo;
  rangeKey: RangeKey;
  onRange: (key: RangeKey) => void;
  // Cambia cuando piden «Actualizar»
  reloadTick: number;
}

export function HistoryView({ assetId, info, rangeKey, onRange, reloadTick }: HistoryViewProps) {
  const { temperature = false, probe = false, humidity = false, vpd = false, irrigation: recorded = false } = info.history ?? {};
  const sensors = (['temperature', 'probe', 'humidity', 'vpd'] as SensorKey[])
    .filter((key) => ({ temperature, probe, humidity, vpd })[key]);
  const hasIrrigation = info.irrigation !== undefined;

  const { data, loading, stale, error, reload } = useHistory(assetId, sensors, hasIrrigation && recorded, rangeKey, reloadTick);
  const range = data?.range;
  const win = data?.window;

  const temperatureSeries = useMemo<LineSeries[]>(() => {
    const series: LineSeries[] = [];
    if (temperature) series.push({ key: 'temperature', label: 'Ambiente', color: COBALT, samples: data?.series.temperature ?? [] });
    if (probe) series.push({ key: 'probe', label: 'Sonda', color: COPPER, samples: data?.series.probe ?? [] });
    return series;
  }, [data, temperature, probe]);
  const humiditySeries = useMemo<LineSeries[]>(
    () => [{ key: 'humidity', label: 'Humedad', color: COBALT, samples: data?.series.humidity ?? [] }], [data]);
  const vpdSeries = useMemo<LineSeries[]>(
    () => [{ key: 'vpd', label: 'VPD', color: COBALT, samples: data?.series.vpd ?? [] }], [data]);

  // Primera y última lectura del período, entre todos los sensores
  const { first, last, gaps } = useMemo(() => {
    let firstT: number | null = null;
    let lastT: number | null = null;
    let cut = false;
    for (const samples of Object.values(data?.series ?? {}) as Sample[][]) {
      if (samples.length === 0) continue;
      if (firstT === null || samples[0].t < firstT) firstT = samples[0].t;
      if (lastT === null || samples[samples.length - 1].t > lastT) lastT = samples[samples.length - 1].t;
      if (data && splitSegments(samples, data.range.bucketMs).length > 1) cut = true;
    }
    return { first: firstT, last: lastT, gaps: cut };
  }, [data]);

  // ── El cursor del tiempo ──────────────────────────────────────────────────
  const [pointer, setPointer] = useState<{ t: number; pinned: boolean } | null>(null);
  // Si la ventana ya se corrió y lo dejó afuera, no cuenta
  const point = pointer && win && pointer.t >= win.from && pointer.t <= win.to ? pointer : null;

  const cursor = useMemo<CursorControls>(() => {
    // Siempre en el centro de un tramo, que es donde están los puntos
    const snap = (t: number) => {
      if (!win || !range) return t;
      const buckets = Math.round((win.to - win.from) / range.bucketMs);
      const index = Math.min(buckets - 1, Math.max(0, Math.floor((t - win.from) / range.bucketMs)));
      return win.from + (index + 0.5) * range.bucketMs;
    };
    const pin = (t: number) => setPointer({ t: snap(t), pinned: true });
    return {
      t: point?.t ?? last,
      active: point !== null,
      tag: point && range ? bucketTag(point.t, range) : '',
      move: (t, pinned) => {
        const snapped = snap(t);
        setPointer((prev) => (prev && prev.t === snapped && prev.pinned === pinned ? prev : { t: snapped, pinned }));
      },
      leave: () => setPointer((prev) => (prev && !prev.pinned ? null : prev)),
      step: (direction) => {
        if (!win || !range) return;
        pin((point?.t ?? last ?? win.to - 1) + direction * range.bucketMs);
      },
      edge: (end) => {
        if (!win) return;
        pin(end === 'first' ? first ?? win.from : last ?? win.to - 1);
      },
      clear: () => setPointer(null),
    };
  }, [point, win, range, first, last]);

  const changeRange = (key: RangeKey) => {
    setPointer(null);
    onRange(key);
  };

  const events = data?.irrigation ?? [];
  const showIrrigation = hasIrrigation && recorded && (events.length > 0 || recordsIrrigation(info.firmware));

  return (
    <div>
      {/* El período vale para todas las tiras: un solo control, arriba */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <RangeTabs value={rangeKey} onChange={changeRange} />
        <p className="flex min-h-[38px] flex-wrap items-center gap-x-3 text-[13px] text-ink-soft">
          {point && range ? (
            <>
              <span className="font-semibold tabular-nums text-ink">{bucketName(point.t, range)}</span>
              {point.pinned && (
                <button
                  type="button" onClick={cursor.clear}
                  className="min-h-[36px] font-semibold text-cobalt underline-offset-2 hover:underline"
                >
                  Volver a lo último
                </button>
              )}
            </>
          ) : last !== null && range ? (
            <span>Lo último que llegó: <span className="tabular-nums">{bucketName(last, range)}</span></span>
          ) : null}
        </p>
      </div>

      {error && (
        <div role="alert" className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-danger/30 bg-danger/5 px-4 py-3 text-[15px] text-danger">
          <span>{error}</span>
          <button type="button" onClick={reload} disabled={loading} className="btn btn-secondary btn-sm">
            {loading ? 'Leyendo…' : 'Reintentar'}
          </button>
        </div>
      )}

      {!data || !range || !win ? (
        !error && (
          <div aria-busy="true" className="mt-4 space-y-4">
            <p className="sr-only">Leyendo el historial…</p>
            {[0, 1, 2].map((i) => <div key={i} className="h-44 animate-pulse rounded-xl bg-mist" />)}
          </div>
        )
      ) : (
        <>
          <div
            aria-busy={loading}
            className={`mt-3 divide-y divide-line border-y border-line transition-opacity duration-200 ${stale ? 'opacity-45' : ''}`}
          >
            {hasIrrigation && (showIrrigation ? (
              <div>
                <IrrigationTimeline events={events} window={win} range={range} cursor={cursor} />
                <IrrigationList events={events} />
              </div>
            ) : (
              <section className="py-5" aria-label="Riego">
                <h3 className="text-[17px] font-semibold">Riego</h3>
                <p className="mt-1.5 text-[15px] text-ink-soft">
                  {recorded
                    ? <>Esta placa tiene el firmware {info.firmware ?? 'anterior'}, que no anota los riegos. El registro empieza con el 1.5.0.</>
                    : 'Todavía no hay registro de riegos para esta placa.'}
                </p>
              </section>
            ))}

            {temperatureSeries.length > 0 && (
              <LineChart
                title="Temperatura" unit="°C" digits={1} series={temperatureSeries}
                window={win} range={range} axis={{ minSpan: 4 }} height={148} cursor={cursor}
              />
            )}
            {humidity && (
              <LineChart
                title="Humedad" unit="%" digits={0} series={humiditySeries}
                window={win} range={range} axis={{ minSpan: 10, floor: 0, ceil: 100 }} cursor={cursor}
              />
            )}
            {vpd && (
              <LineChart
                title="VPD" unit="kPa" digits={2} series={vpdSeries}
                window={win} range={range} axis={{ minSpan: 0.4, floor: 0 }} cursor={cursor}
                reference={VPD_REFERENCE}
              />
            )}
          </div>

          <p className="mt-3 text-[13px] leading-relaxed text-ink-soft">
            {sensors.length > 0 && (
              <>
                Las líneas muestran el promedio {range.bucketText}; la franja clara va de la mínima a la máxima.
                {gaps && ' Donde la línea se corta, la placa no mandó lecturas.'}{' '}
              </>
            )}
            {showIrrigation && 'Las cantidades de riego son estimadas por el caudal de los goteros.'}
          </p>
        </>
      )}
    </div>
  );
}
