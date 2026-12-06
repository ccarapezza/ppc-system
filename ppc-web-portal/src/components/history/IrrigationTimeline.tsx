'use client';

// Tira del riego: una barra por cada riego (o por día, en el período largo).
// El alto es lo que recibió cada planta; el color, quién lo pidió.
import { useMemo } from 'react';
import { barPath, niceAxis, type Axis } from '@/lib/chart-scale';
import {
  dailyTotals, irrigationTotals,
  type DayTotal, type IrrigationEvent, type RangeSpec, type TimeWindow,
} from '@/lib/history-core';
import { RESULT_TEXT, SOURCE_TEXT, formatDuration, formatVolume } from '@/lib/irrigation';
import { number } from '@/components/modules/Panel';
import { ChartFrame, plotWidth, useWidth, type CursorControls, type FrameScales } from './ChartFrame';
import { Swatch } from './LineChart';
import { dayAndClock, dayName } from './format';

// Par validado con el verificador de paletas (distinguible también con daltonismo)
export const SOURCE_COLOR = { manual: 'var(--color-cobalt)', schedule: 'var(--color-copper)' } as const;

const DAY = 24 * 3_600_000;
// Hasta cuántos píxeles de una barra se la toma por señalada
const REACH = 14;

// "3 min 45 s · completo", "2 min de 3 min 45 s · cortado a mano",
// "59 s con la salida encendida"
export function runText(event: IrrigationEvent): string {
  if (event.mode === 'direct') {
    const text = `${formatDuration(event.elapsed)} con la salida encendida`;
    return event.complete ? text : `${text} · ${RESULT_TEXT[event.result]}`;
  }
  const time = event.complete || event.planned <= event.elapsed
    ? formatDuration(event.elapsed)
    : `${formatDuration(event.elapsed)} de ${formatDuration(event.planned)}`;
  return `${time} · ${RESULT_TEXT[event.result]}`;
}

// Lo pedido es más que lo regado: se dibuja el contorno de lo que faltó
const missed = (event: IrrigationEvent) => !event.complete && event.plannedMl > event.ml + 0.05;

interface IrrigationTimelineProps {
  events: IrrigationEvent[];
  window: TimeWindow;
  range: RangeSpec;
  cursor: CursorControls;
  height?: number;
}

export function IrrigationTimeline({ events, window, range, cursor, height = 110 }: IrrigationTimelineProps) {
  // En el período largo las barras de cada riego se pisarían: una por día
  const byDay = range.ms > 7 * DAY;
  const days = useMemo(() => (byDay ? dailyTotals(events) : []), [byDay, events]);
  const totals = useMemo(() => irrigationTotals(events), [events]);

  const axis: Axis = useMemo(() => {
    const top = byDay
      ? Math.max(0, ...days.map((d) => d.manualMl + d.scheduledMl))
      : Math.max(0, ...events.map((e) => Math.max(e.ml, missed(e) ? e.plannedMl : 0)));
    return top > 0 ? niceAxis(0, top, { count: 3, floor: 0 }) : { min: 0, max: 1, step: 1, ticks: [] };
  }, [byDay, days, events]);
  const axisFormat = number(0);

  // Lo que señala el cursor: el riego (o el día) más cercano, si está a mano
  const [frameRef, frameWidth] = useWidth<HTMLDivElement>();
  const reachMs = byDay
    ? DAY / 2
    : (REACH / Math.max(1, plotWidth(frameWidth))) * (window.to - window.from);
  const pointed = <T,>(items: T[], timeOf: (item: T) => number): T | null => {
    if (!cursor.active || cursor.t === null) return null;
    let best: T | null = null;
    let bestDistance = reachMs;
    for (const item of items) {
      const distance = Math.abs(timeOf(item) - cursor.t);
      if (distance <= bestDistance) {
        best = item;
        bestDistance = distance;
      }
    }
    return best;
  };
  const activeDay = byDay ? pointed(days, (d) => d.day + DAY / 2) : null;
  const activeEvent = byDay ? null : pointed(events, (e) => e.start);

  const anyMissed = !byDay && events.some(missed);
  const drippers = events.length > 0 ? events[events.length - 1].drippers : 1;

  return (
    <section className="py-5" aria-label="Riego">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="text-[17px] font-semibold">Riego</h3>
        <ul className="flex min-h-[26px] flex-wrap items-baseline gap-x-4 text-[12px] text-ink-soft sm:text-[13px]">
          <li className="flex items-baseline gap-1.5"><Swatch color={SOURCE_COLOR.manual} />A mano</li>
          <li className="flex items-baseline gap-1.5"><Swatch color={SOURCE_COLOR.schedule} />Programado</li>
          {anyMissed && (
            <li className="flex items-baseline gap-1.5">
              <span aria-hidden className="inline-block size-2.5 translate-y-px rounded-[2px] border border-dashed border-ink-soft" />
              Lo que faltó
            </li>
          )}
        </ul>
      </div>

      {/* Los números del período van adelante: el gráfico los explica */}
      <dl className="mt-3 grid grid-cols-3 gap-3">
        <Figure label="Riegos" value={String(totals.count)} />
        <Figure label="Por planta" value={formatVolume(totals.mlPerPlant)} />
        <Figure label="En total" value={formatVolume(totals.totalMl)} />
      </dl>
      {totals.count > 0 && (
        <p className="mt-1.5 text-[13px] text-ink-soft">
          {[
            totals.manual > 0 && `${totals.manual} a mano`,
            totals.scheduled > 0 && `${totals.scheduled} ${totals.scheduled === 1 ? 'programado' : 'programados'}`,
            totals.incomplete > 0 && `${totals.incomplete} ${totals.incomplete === 1 ? 'cortado' : 'cortados'} antes de tiempo`,
            `${formatDuration(totals.seconds)} con la válvula abierta`,
          ].filter(Boolean).join(' · ')}
        </p>
      )}

      <div className="mt-2" ref={frameRef}>
        <ChartFrame
          window={window} range={range} axis={axis} height={height} unit="mL" baseline
          formatY={(v) => axisFormat.format(v)} cursor={cursor}
          label={`Riego por planta, ${range.label.toLowerCase()}: ${totals.count} ${totals.count === 1 ? 'riego' : 'riegos'}`}
          empty={events.length === 0 ? 'Sin riegos en este período' : undefined}
        >
          {(scales) => (byDay
            ? <DayBars days={days} scales={scales} active={activeDay} />
            : <EventBars events={events} scales={scales} active={activeEvent} />
          )}
        </ChartFrame>
      </div>

      {events.length > 0 && <Detail byDay={byDay} drippers={drippers} day={activeDay} event={activeEvent} />}
    </section>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[12px] text-ink-soft sm:text-[13px]">{label}</dt>
      <dd
        className="mt-0.5 whitespace-nowrap text-[20px] font-semibold leading-tight tabular-nums sm:text-[24px]"
        style={{ fontVariationSettings: '"wdth" 108' }}
      >
        {value}
      </dd>
    </div>
  );
}

// Una barra por riego, parada en la hora en que empezó
function EventBars({ events, scales, active }: { events: IrrigationEvent[]; scales: FrameScales; active: IrrigationEvent | null }) {
  const { x, y, left, right, bottom } = scales;
  const width = right - left < 420 ? 6 : 10;
  const place = (event: IrrigationEvent) => Math.min(Math.max(x(event.start) - width / 2, left), right - width);
  return (
    <>
      {events.map((event) => {
        const barX = place(event);
        const color = SOURCE_COLOR[event.source];
        // Un riego de casi nada igual se tiene que ver
        const barTop = Math.min(y(event.ml), bottom - 2);
        const dim = active !== null && active.id !== event.id;
        return (
          <g key={event.id} opacity={dim ? 0.35 : 1}>
            {missed(event) && (
              <path
                d={barPath(barX, width, y(event.plannedMl), bottom, 4)}
                fill="none" stroke={color} strokeWidth={1} strokeDasharray="2 2"
              />
            )}
            {/* Borde del color del fondo: dos riegos pegados se siguen distinguiendo */}
            <path d={barPath(barX, width, barTop, bottom, 4)} fill={color} stroke="#fff" strokeWidth={1} />
          </g>
        );
      })}
    </>
  );
}

// Una barra por día: abajo lo regado a mano, arriba lo programado
function DayBars({ days, scales, active }: { days: DayTotal[]; scales: FrameScales; active: DayTotal | null }) {
  const { x, y, left, right, bottom } = scales;
  const dayWidth = x(DAY) - x(0);
  const width = Math.min(24, Math.max(4, Math.floor(dayWidth) - 3));
  return (
    <>
      {days.map((day) => {
        const barX = Math.min(Math.max(x(day.day + DAY / 2) - width / 2, left), right - width);
        const manualTop = y(day.manualMl);
        const stackTop = y(day.manualMl + day.scheduledMl);
        const both = day.manualMl > 0 && day.scheduledMl > 0;
        const dim = active !== null && active.day !== day.day;
        return (
          <g key={day.day} opacity={dim ? 0.35 : 1}>
            {day.manualMl > 0 && (
              <path d={barPath(barX, width, Math.min(manualTop, bottom - 2), bottom, both ? 0 : 4)} fill={SOURCE_COLOR.manual} />
            )}
            {day.scheduledMl > 0 && (
              <path
                d={barPath(barX, width, Math.min(stackTop, (both ? manualTop : bottom) - 2), both ? manualTop - 2 : bottom, 4)}
                fill={SOURCE_COLOR.schedule}
              />
            )}
          </g>
        );
      })}
    </>
  );
}

// Renglón debajo de la tira: lo que señala el cursor
function Detail({ event, day, byDay, drippers }: {
  event: IrrigationEvent | null; day: DayTotal | null; byDay: boolean; drippers: number;
}) {
  let text: string;
  if (event) {
    const total = event.drippers > 1 ? ` (${formatVolume(event.totalMl)} entre ${event.drippers} goteros)` : '';
    text = `${dayAndClock(event.start)}${event.approximate ? ' aprox.' : ''} · ${formatVolume(event.ml)} por planta${total} · ` +
      `${SOURCE_TEXT[event.source]} · ${runText(event)}`;
  } else if (day) {
    const parts = [
      day.manualMl > 0 && `${formatVolume(day.manualMl)} a mano`,
      day.scheduledMl > 0 && `${formatVolume(day.scheduledMl)} programado`,
    ].filter(Boolean);
    text = `${dayName(day.day)} · ${day.count} ${day.count === 1 ? 'riego' : 'riegos'} · ` +
      `${formatVolume(day.manualMl + day.scheduledMl)} por planta${parts.length > 1 ? ` (${parts.join(' y ')})` : ''}`;
  } else {
    text = byDay
      ? 'Cada barra es lo que recibió una planta en un día.'
      : `Cada barra es un riego: lo que recibió una planta${drippers > 1 ? ` (hay ${drippers} goteros)` : ''}.`;
  }
  return (
    <p className={`mt-1 min-h-[40px] pl-10 text-[13px] leading-5 sm:min-h-[20px] ${event || day ? 'text-ink' : 'text-ink-soft'}`}>
      {text}
    </p>
  );
}
