'use client';

import type { DigitalOutput, Alarm } from '@/types/mqtt';
import { Panel } from './Panel';

interface TimerPanelProps {
  digitalOutputs?: DigitalOutput[];
  alarms?: Alarm[];
  // Salidas con una orden enviada que la placa todavía no confirmó
  pendingOutputIds?: ReadonlySet<number>;
  onOutputToggle: (outputId: number, currentState: boolean) => void;
}

const formatAlarmTime = (hour: number, minute: number) => {
  return `${hour.toString().padStart(2, '0')}:${minute.toString().padStart(2, '0')}`;
};

export const TimerPanel: React.FC<TimerPanelProps> = ({ digitalOutputs, alarms, pendingOutputIds, onOutputToggle }) => {
  const onCount = digitalOutputs?.filter((o) => o.state).length ?? 0;

  return (
    <>
      {digitalOutputs && digitalOutputs.length > 0 && (
        <Panel title="Salidas" aside={`${onCount} de ${digitalOutputs.length} encendidas`}>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {digitalOutputs.map((output) => {
              const pending = pendingOutputIds?.has(output.id) ?? false;
              return (
                <button
                  key={output.id}
                  type="button"
                  role="switch"
                  aria-checked={output.state}
                  aria-busy={pending}
                  disabled={pending}
                  onClick={() => onOutputToggle(output.id, output.state)}
                  className="flex min-h-[60px] items-center justify-between gap-3 rounded-lg border border-line px-4 py-3 text-left transition-[border-color,transform] duration-150 hover:border-ink/30 active:scale-[0.98] disabled:cursor-wait"
                >
                  <span className="min-w-0">
                    <span className="block font-semibold">Salida {output.id}</span>
                    <span className="block text-[13px] text-ink-soft">
                      {pending ? 'Enviando…' : output.state ? 'Encendida' : 'Apagada'}
                      {output.pin !== undefined && ` · pin ${output.pin}`}
                    </span>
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
