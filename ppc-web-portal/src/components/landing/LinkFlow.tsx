import type { ReactNode } from 'react';
import { Logo } from '@/components/Logo';

// Los cuatro pasos para vincular una placa, unidos por una pista de cobre
// como las de la placa. Los datos de las pantallas son de ejemplo.
const SAMPLE_AP = 'PPC-AP_14752334';
const SAMPLE_CODE = 'K7M2XQ';

type Step = { title: string; body: ReactNode; picture: ReactNode };

const STEPS: Step[] = [
  {
    title: 'Enchufá la placa',
    body: (
      <>
        Al encenderse crea su propia red Wi‑Fi: <Term>PPC-AP_</Term> y un número.
      </>
    ),
    picture: <BoardBroadcast />,
  },
  {
    title: 'Conectala a tu Wi‑Fi',
    body: (
      <>
        Desde el celular entrá a esa red y se abre la página de la placa. Elegí tu Wi‑Fi, escribí la clave y
        tocá <b className="font-semibold text-white">Conectar</b>. Volvé a tu Wi‑Fi y esperá un par de minutos.
      </>
    ),
    picture: <WifiScreen />,
  },
  {
    title: 'Anotá el código',
    body: (
      <>
        Entrá otra vez a <Term>PPC-AP_</Term> y abrí <b className="font-semibold text-white">Vincular</b>.
        Vas a ver 6 letras y números, que cambian cada 5 minutos.
      </>
    ),
    picture: <CodeScreen />,
  },
  {
    title: 'Ingresalo en el portal',
    body: (
      <>
        Ya en tu Wi‑Fi, entrá con tu cuenta, tocá <b className="font-semibold text-white">Vincular placa</b> y
        escribí el código. La placa queda en tu cuenta.
      </>
    ),
    picture: <PortalScreen />,
  },
];

// Nombres que el usuario va a ver en el celular (la red de la placa)
function Term({ children }: { children: ReactNode }) {
  return <span className="whitespace-nowrap font-semibold text-white">{children}</span>;
}

export function LinkFlow() {
  return (
    <section id="vincular" className="bg-mask text-white" aria-labelledby="vincular-titulo">
      <div className="mx-auto max-w-[1240px] px-4 py-16 sm:px-6 lg:px-8 lg:py-24">
        <div className="mb-12 grid gap-4 lg:mb-14 lg:grid-cols-12 lg:items-end">
          <h2 id="vincular-titulo" className="display text-[clamp(2rem,3.6vw,3rem)] lg:col-span-7">
            Vinculá tu placa en cuatro pasos
          </h2>
          <p className="max-w-[52ch] text-[17px] text-white/80 lg:col-span-5">
            Son unos cinco minutos. Necesitás la placa enchufada, tu celular y la clave de tu Wi‑Fi.
          </p>
        </div>

        <ol className="relative grid gap-0 lg:grid-cols-4 lg:gap-6">
          {/* Pista horizontal (escritorio): del primer via al último */}
          <div
            aria-hidden
            className="trace pointer-events-none absolute hidden h-[3px] rounded-full lg:block"
            style={{ top: 'calc(248px + 24px + 16px)', left: '17px', right: 'calc((100% - 72px) / 4 - 17px)' }}
          >
            <div className="signal-track absolute inset-0">
              <span className="signal-dot absolute left-0 top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full" />
            </div>
          </div>

          {STEPS.map((step, i) => (
            <li
              key={step.title}
              className="relative grid grid-cols-[34px_minmax(0,1fr)] gap-x-4 pb-12 last:pb-0 md:grid-cols-[34px_minmax(0,1fr)_minmax(0,1fr)] md:gap-x-6 lg:block lg:pb-0"
            >
              {/* Tramo vertical de pista (celular y tablet) */}
              {i < STEPS.length - 1 && (
                <span aria-hidden className="trace absolute bottom-0 left-[15.5px] top-[34px] w-[3px] lg:hidden" />
              )}

              <div className="col-start-2 row-start-2 mt-5 h-[248px] overflow-hidden rounded-2xl bg-white md:col-start-3 md:row-start-1 md:mt-0 lg:mb-6">
                {step.picture}
              </div>

              <span
                className="relative z-10 col-start-1 row-start-1 flex size-[34px] items-center justify-center rounded-full border-[3px] border-pad bg-mask-deep font-mono text-sm font-bold"
                aria-hidden
              >
                {i + 1}
              </span>

              <div className="col-start-2 row-start-1 lg:mt-4">
                <h3 className="text-[19px] font-semibold leading-snug" style={{ fontVariationSettings: '"wdth" 110' }}>
                  <span className="sr-only">Paso {i + 1}: </span>
                  {step.title}
                </h3>
                <p className="mt-2 text-[16px] leading-relaxed text-white/80">{step.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/* ---------- Pantallas de ejemplo ---------- */

function Phone({ children }: { children: ReactNode }) {
  return (
    <div className="relative mx-auto mt-4 h-[300px] w-[212px] rounded-[34px] bg-ink p-[7px] shadow-[0_12px_30px_-12px_rgb(12_27_38/0.45)]">
      <div className="flex h-full flex-col overflow-hidden rounded-[27px] bg-white text-ink">
        <div className="flex items-center justify-between px-5 pb-1 pt-2.5 text-[11px] font-semibold" aria-hidden>
          <span>21:30</span>
          <span className="h-[14px] w-[52px] rounded-full bg-ink" />
          <span className="flex items-center gap-1">
            <WifiGlyph className="h-[10px] w-[13px]" />
            <span className="h-[9px] w-[18px] rounded-[3px] border border-ink p-[1px]">
              <span className="block h-full w-3/4 rounded-[1px] bg-ink" />
            </span>
          </span>
        </div>
        {children}
      </div>
    </div>
  );
}

// Barra de la página que sirve la propia placa (mismo degradé que su web)
function BoardPageBar() {
  return (
    <div className="flex h-8 items-center bg-[linear-gradient(120deg,#155799,#159957)] px-3 text-white">
      <Logo className="h-3.5 w-auto" />
    </div>
  );
}

function WifiGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 15" className={className} fill="currentColor" aria-hidden>
      <path d="M10 15l3.2-3.6a4.6 4.6 0 0 0-6.4 0L10 15zm-5.4-6l1.6 1.8a5.8 5.8 0 0 1 7.6 0L15.4 9a8.2 8.2 0 0 0-10.8 0zM1 5l1.6 1.8a10.8 10.8 0 0 1 14.8 0L19 5A13.2 13.2 0 0 0 1 5z" />
    </svg>
  );
}

function BoardBroadcast() {
  return (
    <div className="relative h-full">
      {/* eslint-disable-next-line @next/next/no-img-element -- WebP ya optimizado a mano */}
      <img
        src="/placa-ppc-recorte.webp"
        alt=""
        width={640}
        height={450}
        loading="lazy"
        className="absolute inset-x-0 bottom-2 mx-auto h-[78%] w-auto max-w-[92%] object-contain"
      />
      <div className="absolute left-4 top-4 flex items-center gap-2 rounded-lg bg-ink px-2.5 py-1.5 text-white">
        <WifiGlyph className="h-3 w-4 text-signal" />
        <span className="font-mono text-[13px]">{SAMPLE_AP}</span>
      </div>
    </div>
  );
}

function WifiScreen() {
  return (
    <Phone>
      <BoardPageBar />
      <div className="space-y-2 px-3.5 pt-2.5 text-[13px]">
        <div>
          <div className="mb-0.5 text-ink-soft">Red</div>
          <div className="flex h-7 items-center justify-between rounded-md border border-line px-2.5 font-medium">
            Casa
            <span aria-hidden className="text-ink-soft">▾</span>
          </div>
        </div>
        <div>
          <div className="mb-0.5 text-ink-soft">Clave</div>
          <div className="flex h-7 items-center rounded-md border border-line px-2.5 tracking-[0.2em]">••••••••</div>
        </div>
        <div className="flex h-7 items-center justify-center rounded-md bg-[#155799] font-semibold text-white">Conectar</div>
      </div>
    </Phone>
  );
}

function CodeScreen() {
  return (
    <Phone>
      <BoardPageBar />
      <div className="px-3.5 pt-4 text-center">
        <div className="text-[13px] font-semibold">Código de vinculación</div>
        <div className="mx-auto mt-3 rounded-md bg-signal px-2 py-2.5 font-mono text-[25px] font-bold tracking-[0.14em] text-ink">
          {SAMPLE_CODE}
        </div>
        <div className="mt-2.5 text-[13px] text-ink-soft">Cambia cada 5 minutos</div>
      </div>
    </Phone>
  );
}

function PortalScreen() {
  return (
    <Phone>
      <div className="flex h-8 items-center border-b border-line px-3.5">
        <Logo className="h-3 w-auto" />
      </div>
      <div className="px-3.5 pt-3">
        <div className="text-[14px] font-semibold">Vincular placa</div>
        <div className="mt-2.5 grid grid-cols-6 gap-1">
          {SAMPLE_CODE.split('').map((ch, i) => (
            <span
              key={i}
              className="flex h-8 items-center justify-center rounded-md border border-ink/25 font-mono text-[15px] font-bold"
            >
              {ch}
            </span>
          ))}
        </div>
        <div className="mt-3 flex items-center gap-2 rounded-md bg-mist px-2.5 py-2 text-[13px] font-semibold text-mask">
          <span className="flex size-4 items-center justify-center rounded-full bg-online text-[10px] text-white" aria-hidden>
            ✓
          </span>
          Placa vinculada
        </div>
      </div>
    </Phone>
  );
}
