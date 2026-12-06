'use client';

// Marco de una tira del historial: ejes, grilla y el cursor del tiempo.
// Todas las tiras comparten ventana, ancho y márgenes, así que una misma hora
// cae en la misma vertical en todas: el cursor las cruza como una sola línea.
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { linear, timeTicks, type Axis, type Scale } from '@/lib/chart-scale';
import type { RangeSpec, TimeWindow } from '@/lib/history-core';
import { tickLabel } from './format';

// El cursor del tiempo, compartido por todas las tiras
export interface CursorControls {
  // Momento que se está leyendo (centro de un tramo): el señalado o, en
  // reposo, lo último que llegó. null si no hay datos.
  t: number | null;
  // Alguien lo está señalando (si no, es la posición de reposo y no se dibuja)
  active: boolean;
  // Etiqueta corta de ese momento, para acompañar la línea
  tag: string;
  // pinned: queda ahí hasta que lo suelten (dedo o teclado); si no, se va con el mouse
  move: (t: number, pinned: boolean) => void;
  leave: () => void;
  step: (direction: -1 | 1) => void;
  edge: (end: 'first' | 'last') => void;
  clear: () => void;
}

export interface FrameScales {
  x: Scale;
  y: Scale;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

// Márgenes del dibujo, iguales en todas las tiras
const GUTTER = 40;
const RIGHT = 12;
const TOP = 24;
const BOTTOM = 22;
// Un dedo que se mueve menos que esto todavía no está arrastrando
const DRAG_SLOP = 6;

// Ancho de la zona de dibujo en un marco de ese ancho
export const plotWidth = (frameWidth: number) => Math.max(0, frameWidth - GUTTER - RIGHT);

export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

interface ChartFrameProps {
  window: TimeWindow;
  range: RangeSpec;
  // Eje vertical; sin marcas (ticks vacío) cuando no hay nada que medir
  axis: Axis;
  // Alto de la zona de dibujo
  height: number;
  unit: string;
  formatY: (value: number) => string;
  // La base es el cero de una cantidad: se marca más fuerte
  baseline?: boolean;
  cursor: CursorControls;
  // Qué muestra la tira, para quien no la ve
  label: string;
  // Texto en el medio cuando no hay datos
  empty?: string;
  children: (scales: FrameScales) => ReactNode;
}

export function ChartFrame({
  window: win, range, axis, height, unit, formatY, baseline, cursor, label, empty, children,
}: ChartFrameProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const touch = useRef<{ id: number; x: number; dragging: boolean } | null>(null);

  const left = GUTTER;
  const right = Math.max(left, width - RIGHT);
  const top = TOP;
  const bottom = TOP + height;
  const ready = right - left > 40;
  const x = linear(win.from, win.to, left, right);
  const y = linear(axis.min, axis.max, bottom, top);
  const ticks = ready ? timeTicks(win.from, win.to, Math.floor((right - left) / 64)) : [];
  // El cambio de día se destaca sólo entre marcas de horas
  const mixed = ticks.some((tick) => !tick.day);

  const timeAt = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const px = Math.min(Math.max(event.clientX - box.left, left), right);
    return win.from + ((px - left) / (right - left)) * (win.to - win.from);
  };

  // Mouse: el cursor sigue al puntero y se va con él. Dedo: un toque lo deja
  // clavado ahí y arrastrar de costado lo lleva; deslizar hacia arriba o abajo
  // mueve la página (touch-action: pan-y) y no toca el cursor.
  const onPointerDown = (event: PointerEvent<SVGSVGElement>) => {
    if (event.pointerType === 'mouse') return;
    touch.current = { id: event.pointerId, x: event.clientX, dragging: false };
  };
  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    if (!ready) return;
    if (event.pointerType === 'mouse') {
      cursor.move(timeAt(event), false);
      return;
    }
    const current = touch.current;
    if (!current || current.id !== event.pointerId) return;
    if (!current.dragging && Math.abs(event.clientX - current.x) < DRAG_SLOP) return;
    current.dragging = true;
    cursor.move(timeAt(event), true);
  };
  const onPointerUp = (event: PointerEvent<SVGSVGElement>) => {
    if (event.pointerType === 'mouse' || !ready) return;
    if (touch.current?.id === event.pointerId && !touch.current.dragging) cursor.move(timeAt(event), true);
    touch.current = null;
  };
  const onPointerCancel = () => {
    touch.current = null;
  };
  const onPointerLeave = (event: PointerEvent<SVGSVGElement>) => {
    if (event.pointerType === 'mouse') cursor.leave();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    switch (event.key) {
      case 'ArrowLeft': cursor.step(-1); break;
      case 'ArrowRight': cursor.step(1); break;
      case 'Home': cursor.edge('first'); break;
      case 'End': cursor.edge('last'); break;
      case 'Escape':
        // Con el cursor puesto, Escape lo suelta; sin él, cierra la placa
        if (!cursor.active) return;
        cursor.clear();
        event.stopPropagation();
        break;
      default: return;
    }
    event.preventDefault();
  };

  const showCursor = ready && cursor.active && cursor.t !== null;
  const cursorX = showCursor ? Math.round(x(cursor.t as number)) + 0.5 : 0;
  const tagWidth = cursor.tag.length * 6.2 + 14;
  const tagX = Math.min(Math.max(cursorX - tagWidth / 2, left), Math.max(left, right - tagWidth));

  return (
    <div
      ref={ref}
      tabIndex={0}
      role="group"
      aria-label={`${label}. Con las flechas se recorre el tiempo.`}
      onKeyDown={onKeyDown}
      className="rounded-md outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt"
      style={{ height: TOP + height + BOTTOM }}
    >
      {width > 0 && (
        <svg
          width={width}
          height={TOP + height + BOTTOM}
          role="img"
          aria-label={label}
          className="block touch-pan-y select-none text-[11px] tabular-nums"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          onPointerLeave={onPointerLeave}
        >
          {/* Grilla: lo que acompaña, apenas visible */}
          {ticks.map((tick) => {
            const px = Math.round(x(tick.t)) + 0.5;
            return (
              <line
                key={tick.t} x1={px} x2={px} y1={top} y2={bottom + (tick.day && mixed ? 5 : 3)}
                className={tick.day && mixed ? 'stroke-ink/25' : 'stroke-line'}
              />
            );
          })}
          {axis.ticks.map((value) => {
            const py = Math.round(y(value)) + 0.5;
            const base = baseline && value === axis.min;
            return <line key={value} x1={left} x2={right} y1={py} y2={py} className={base ? 'stroke-ink/40' : 'stroke-line'} />;
          })}
          {/* Sin nada que medir queda la base, para que la tira no flote */}
          {axis.ticks.length === 0 && ready && (
            <line x1={left} x2={right} y1={bottom + 0.5} y2={bottom + 0.5} className="stroke-line" />
          )}

          {showCursor && <line x1={cursorX} x2={cursorX} y1={top - 4} y2={bottom} className="stroke-ink/70" />}

          {ready && children({ x, y, left, right, top, bottom })}

          {/* Ejes */}
          {axis.ticks.length > 0 && (
            <text x={left - 7} y={top - 10} textAnchor="end" className="fill-ink-soft">{unit}</text>
          )}
          {axis.ticks.map((value) => (
            <text key={value} x={left - 7} y={y(value)} dy="0.34em" textAnchor="end" className="fill-ink-soft">
              {formatY(value)}
            </text>
          ))}
          {ticks.map((tick) => {
            const px = x(tick.t);
            const atEdge = px > right - 22;
            return (
              <text
                key={tick.t} x={atEdge ? right : px} y={bottom + 17} textAnchor={atEdge ? 'end' : 'middle'}
                className={tick.day && mixed ? 'fill-ink' : 'fill-ink-soft'}
              >
                {tickLabel(tick.t, tick.day, range)}
              </text>
            );
          })}

          {showCursor && (
            <g>
              <rect x={tagX} y={top - 21} width={tagWidth} height={17} rx={3} className="fill-ink" />
              <text x={tagX + tagWidth / 2} y={top - 9} textAnchor="middle" className="fill-white">{cursor.tag}</text>
            </g>
          )}

          {empty && ready && (
            <text
              x={(left + right) / 2} y={(top + bottom) / 2} dy="0.34em" textAnchor="middle"
              className="fill-ink-soft text-[14px]"
            >
              {empty}
            </text>
          )}
        </svg>
      )}
    </div>
  );
}
