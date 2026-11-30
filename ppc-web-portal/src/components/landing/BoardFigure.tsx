// Render de la placa con llamadas de plano técnico. Las coordenadas están en
// píxeles de la imagen (1050 × 832); las etiquetas se ubican en %
// para que acompañen a la imagen a cualquier ancho.
const W = 1050;
const H = 832;
const LABEL_Y_TOP = 26;
const LABEL_Y_BOTTOM = 800;

type Callout = {
  label: string;
  // punto sobre el componente
  x: number;
  y: number;
  // la línea sube o baja hasta la fila de etiquetas
  side: 'top' | 'bottom';
  align: 'center' | 'start';
};

const CALLOUTS: Callout[] = [
  { label: 'Módulo Wi‑Fi', x: 182, y: 214, side: 'top', align: 'center' },
  { label: 'Relé', x: 672, y: 150, side: 'top', align: 'center' },
  { label: 'Luz de estado', x: 798, y: 216, side: 'top', align: 'start' },
  { label: 'Borneras de salida', x: 450, y: 560, side: 'bottom', align: 'center' },
];

const LED = { x: 798, y: 228 };
const pct = (v: number, total: number) => `${(v / total) * 100}%`;

export function BoardFigure() {
  return (
    <figure className="board-figure relative mx-auto w-full max-w-[760px] py-2 sm:py-8 lg:py-10">
      <div className="relative" style={{ aspectRatio: `${W} / ${H}` }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- WebP en dos tamaños ya optimizados */}
        <img
          src="/placa-ppc-760.webp"
          srcSet="/placa-ppc-760.webp 760w, /placa-ppc.webp 1050w"
          sizes="(min-width: 1024px) 60vw, 100vw"
          width={W}
          height={H}
          alt="Placa controladora PPC: módulo Wi‑Fi, relé, luz de estado y borneras de salida"
          className="absolute inset-0 h-full w-full"
          fetchPriority="high"
        />

        {/* LED de estado "respirando": la placa está en línea */}
        <span
          aria-hidden
          className="led-glow pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full"
          style={{ left: pct(LED.x, W), top: pct(LED.y, H), width: '7%', aspectRatio: '1' }}
        />

        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="pointer-events-none absolute inset-0 hidden h-full w-full overflow-visible sm:block"
          aria-hidden
        >
          {CALLOUTS.map((c, i) => {
            const y2 = c.side === 'top' ? LABEL_Y_TOP + 22 : LABEL_Y_BOTTOM - 26;
            return (
              <g key={c.label}>
                <line
                  x1={c.x}
                  y1={c.y}
                  x2={c.x}
                  y2={y2}
                  pathLength={1}
                  className="callout-line"
                  style={{ animationDelay: `${450 + i * 90}ms` }}
                  stroke="var(--color-cobalt)"
                  strokeWidth={1.5}
                  vectorEffect="non-scaling-stroke"
                />
                <circle cx={c.x} cy={c.y} r={7} fill="#fff" stroke="var(--color-cobalt)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
                <circle cx={c.x} cy={c.y} r={2.5} fill="var(--color-cobalt)" />
              </g>
            );
          })}
        </svg>

        {CALLOUTS.map((c, i) => (
          <span
            key={c.label}
            className={`callout-label absolute hidden whitespace-nowrap text-[13px] font-semibold leading-none text-ink sm:block ${
              c.align === 'center' ? '-translate-x-1/2' : '-translate-x-[6px]'
            } ${c.side === 'top' ? '-translate-y-full' : ''}`}
            style={{
              left: pct(c.x, W),
              top: pct(c.side === 'top' ? LABEL_Y_TOP + 16 : LABEL_Y_BOTTOM - 18, H),
              animationDelay: `${800 + i * 90}ms`,
            }}
          >
            {c.label}
          </span>
        ))}
      </div>
      <figcaption className="sr-only">Imagen ilustrativa de una placa PPC</figcaption>
    </figure>
  );
}
