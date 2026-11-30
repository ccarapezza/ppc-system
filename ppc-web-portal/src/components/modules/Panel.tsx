import type { ReactNode } from 'react';

// Marco común de los paneles del detalle de una placa
export function Panel({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-line p-5">
      <div className="mb-4 flex items-baseline justify-between gap-3">
        <h3 className="text-[17px] font-semibold">{title}</h3>
        {aside && <div className="text-[13px] text-ink-soft">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

// Lectura grande con su unidad
export function Reading({ label, value, unit }: { label: string; value?: string; unit: string }) {
  return (
    <div className="min-w-0 rounded-lg bg-mist px-4 py-3.5">
      <div className="text-[13px] text-ink-soft">{label}</div>
      <div
        className="mt-1 whitespace-nowrap text-[32px] font-semibold leading-none tabular-nums"
        style={{ fontVariationSettings: '"wdth" 108' }}
      >
        {value ?? '—'}
        <span className="ml-1.5 text-[15px] font-medium text-ink-soft">{unit}</span>
      </div>
    </div>
  );
}

export function SensorError({ title }: { title: string }) {
  return (
    <Panel title={title}>
      <p className="text-[15px] text-danger">El sensor no está dando lecturas. Revisá que esté bien conectado a la placa.</p>
    </Panel>
  );
}

export const number = (digits: number) =>
  new Intl.NumberFormat('es-AR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
