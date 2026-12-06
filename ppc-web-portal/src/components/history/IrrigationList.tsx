'use client';

// Los riegos del período, uno por renglón, del más nuevo al más viejo: es
// también la versión en texto de la tira del riego.
import { useState } from 'react';
import type { IrrigationEvent } from '@/lib/history-core';
import { formatVolume } from '@/lib/irrigation';
import { SOURCE_COLOR, runText } from './IrrigationTimeline';
import { Swatch } from './LineChart';
import { dayAndClock } from './format';

// Cuántos se muestran antes de pedir el resto
const FIRST = 8;

const SOURCE_LABEL = { manual: 'A mano', schedule: 'Programado' } as const;

export function IrrigationList({ events }: { events: IrrigationEvent[] }) {
  const [all, setAll] = useState(false);
  if (events.length === 0) return null;
  const newestFirst = [...events].reverse();
  const shown = all ? newestFirst : newestFirst.slice(0, FIRST);
  const now = Date.now();

  return (
    <div className="pb-5">
      <h4 className="text-[13px] font-medium text-ink-soft">Cada riego</h4>
      <ul className="mt-1 divide-y divide-line border-y border-line">
        {shown.map((event) => (
          <li key={event.id} className="flex items-start justify-between gap-4 py-2.5">
            <div className="min-w-0">
              <p className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                <span className="font-semibold tabular-nums">{dayAndClock(event.start, now)}</span>
                <span className="flex items-baseline gap-1.5 text-[13px] text-ink-soft">
                  <Swatch color={SOURCE_COLOR[event.source]} />
                  {SOURCE_LABEL[event.source]}
                </span>
              </p>
              <p className="mt-0.5 text-[13px] text-ink-soft">
                {runText(event)}
                {event.approximate ? ' · hora aproximada' : ''}
              </p>
            </div>
            <div className="shrink-0 text-right">
              <p className="whitespace-nowrap font-semibold tabular-nums">
                {formatVolume(event.ml)} <span className="text-[13px] font-normal text-ink-soft">por planta</span>
              </p>
              {event.drippers > 1 && (
                <p className="mt-0.5 whitespace-nowrap text-[13px] tabular-nums text-ink-soft">
                  {formatVolume(event.totalMl)} entre {event.drippers} goteros
                </p>
              )}
            </div>
          </li>
        ))}
      </ul>
      {newestFirst.length > FIRST && (
        <button
          type="button"
          onClick={() => setAll(!all)}
          className="mt-2 min-h-[36px] text-[14px] font-semibold text-cobalt underline-offset-2 hover:underline"
        >
          {all ? 'Ver menos' : `Ver los ${newestFirst.length} riegos`}
        </button>
      )}
    </div>
  );
}
