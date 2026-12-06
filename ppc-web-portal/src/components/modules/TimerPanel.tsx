'use client';

import { useState } from 'react';
import type { DigitalOutput, Alarm } from '@/types/mqtt';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { formatVolume } from '@/lib/irrigation';
import { Panel } from './Panel';

interface TimerPanelProps {
  digitalOutputs?: DigitalOutput[];
  alarms?: Alarm[];
  // Salidas con una orden enviada que la placa todavía no confirmó
  pendingOutputIds?: ReadonlySet<number>;
  // Última orden fallida de cada salida
  outputErrors?: ReadonlyMap<number, string>;
  // Sin conexión no se pueden mandar órdenes: la placa no las recibiría
  online?: boolean;
  // La salida que maneja la válvula de riego, si la placa tiene riego:
  // encenderla a mano abre la válvula sin tiempo de corte, y se confirma
  irrigation?: { channel: number; lph: number; drippers: number };
  onOutputToggle: (outputId: number, currentState: boolean) => void;
}

const formatAlarmTime = (hour: number, minute: number) => {
  return `${hour.toString().padStart(2, '0')}:${minute.toString().padStart(2, '0')}`;
};

export const TimerPanel: React.FC<TimerPanelProps> = ({ digitalOutputs, alarms, pendingOutputIds, outputErrors, online = true, irrigation, onOutputToggle }) => {
  const onCount = digitalOutputs?.filter((o) => o.state).length ?? 0;
  const [confirmingValve, setConfirmingValve] = useState(false);

  const toggle = (output: DigitalOutput) => {
    if (irrigation && output.id === irrigation.channel && !output.state) setConfirmingValve(true);
    else onOutputToggle(output.id, output.state);
  };

  return (
    <>
      {digitalOutputs && digitalOutputs.length > 0 && (
        <Panel title="Salidas" aside={`${onCount} de ${digitalOutputs.length} encendidas`}>
          {!online && (
            <p className="mb-3 rounded-lg bg-mist px-4 py-3 text-[14px] leading-relaxed text-ink-soft">
              <b className="font-semibold text-ink">La placa está sin conexión.</b> Se ve el último estado que
              informó y no se pueden cambiar las salidas. Mientras alguien usa la página de la placa, la placa se
              desconecta de la nube: vuelve sola menos de un minuto después de cerrarla.
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {digitalOutputs.map((output) => {
              const pending = pendingOutputIds?.has(output.id) ?? false;
              const failure = outputErrors?.get(output.id);
              return (
                <button
                  key={output.id}
                  type="button"
                  role="switch"
                  aria-checked={output.state}
                  aria-busy={pending}
                  disabled={pending || !online}
                  onClick={() => toggle(output)}
                  className={`flex min-h-[60px] items-center justify-between gap-3 rounded-lg border px-4 py-3 text-left transition-[border-color,transform] duration-150 hover:border-ink/30 active:scale-[0.98] disabled:cursor-not-allowed aria-busy:cursor-wait ${failure ? 'border-danger/50' : 'border-line'} ${online ? '' : 'opacity-60'}`}
                >
                  <span className="min-w-0">
                    <span className="block font-semibold">
                      Salida {output.id + 1}
                      {irrigation?.channel === output.id && <span className="font-normal text-ink-soft"> · válvula de riego</span>}
                    </span>
                    <span className="block text-[13px] text-ink-soft">
                      {pending ? 'Enviando…' : output.state ? 'Encendida' : 'Apagada'}
                      {output.pin !== undefined && ` · pin ${output.pin}`}
                    </span>
                    {failure && (
                      <span role="alert" className="mt-0.5 block text-[13px] font-medium text-danger">
                        {failure}
                      </span>
                    )}
                  </span>
                  <span
                    aria-hidden
                    className={`relative h-7 w-12 shrink-0 rounded-full transition-colors duration-200 ${
                      output.state ? 'bg-online' : 'bg-ink/20'
                    } ${pending ? 'animate-pulse' : ''}`}
                  >
                    <span
                      className={`absolute top-1 left-1 size-5 rounded-full bg-white shadow-sm transition-transform duration-200 ease-out ${
                        output.state ? 'translate-x-5' : ''
                      }`}
                    />
                  </span>
                </button>
              );
            })}
          </div>

          {irrigation && (
            <ConfirmDialog
              open={confirmingValve}
              title="¿Abrir la válvula a mano?"
              confirmLabel="Abrir la válvula"
              onConfirm={() => {
                setConfirmingValve(false);
                onOutputToggle(irrigation.channel, false);
              }}
              onCancel={() => setConfirmingValve(false)}
            >
              <p>
                La salida {irrigation.channel + 1} maneja la válvula de riego. Encendida a mano{' '}
                <b className="font-semibold">queda abierta hasta que la apagues</b>: no tiene tiempo de corte.
              </p>
              <p className="mt-3 rounded-lg bg-signal/25 px-3 py-2 text-[14px] font-medium">
                Con {irrigation.drippers === 1 ? '1 gotero' : `${irrigation.drippers} goteros`} de{' '}
                {new Intl.NumberFormat('es-AR', { maximumFractionDigits: 1 }).format(irrigation.lph)} L/h son unos{' '}
                {formatVolume(irrigation.lph * irrigation.drippers * 1000)} por hora.
              </p>
              <p className="mt-3 text-[14px] text-ink-soft">
                Para regar una cantidad y que corte sola, usá «Regar» en el panel de riego.
              </p>
            </ConfirmDialog>
          )}
        </Panel>
      )}

      {alarms && alarms.length > 0 && (
        <Panel title="Horarios programados">
          <ul className="divide-y divide-line">
            {alarms.map((alarm) => (
              <li key={alarm.id} className={`flex items-center gap-4 py-3 first:pt-0 last:pb-0 ${alarm.enabled ? '' : 'opacity-55'}`}>
                <span className="w-[4.5ch] shrink-0 font-mono text-[20px] font-bold tabular-nums">
                  {formatAlarmTime(alarm.hour, alarm.minute)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">
                    {alarm.action === 'ON' ? 'Enciende' : 'Apaga'} el canal {alarm.channel}
                  </span>
                  {alarm.description && <span className="block truncate text-[13px] text-ink-soft">{alarm.description}</span>}
                </span>
                <span className="shrink-0 text-[13px] text-ink-soft">{alarm.enabled ? 'Activo' : 'Pausado'}</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </>
  );
};
