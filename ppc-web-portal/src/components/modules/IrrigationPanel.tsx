'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Irrigation, IrrigationResult } from '@/types/mqtt';
import type { WriteResult } from '@/contexts/DeviceContext';
import {
  MAX_DRIPPERS, MAX_LPH, MAX_SECONDS, MIN_LPH,
  formatClock, formatDuration, formatVolume, mlForSeconds, parseNumber, secondsForMl,
} from '@/lib/irrigation';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Panel, number } from './Panel';

interface IrrigationPanelProps {
  deviceId: string;
  deviceName: string;
  irrigation: Irrigation;
  // La salida del canal está encendida (por el pulso o a mano)
  outputOn: boolean;
  online: boolean;
  // Escribe un atributo de la placa en la nube
  write: (name: string, value: unknown) => Promise<WriteResult>;
  refresh: () => void;
}

type Mode = 'ml' | 'time';
type Busy = 'start' | 'stop' | 'config' | null;

// Cuánto se espera a que la placa confirme una orden
const CONFIRM_TIMEOUT_MS = 12000;
// Pulsos más largos que esto llevan un aviso en la confirmación
const LONG_PULSE_SECONDS = 600;

const resultText: Record<IrrigationResult, string> = {
  none: '',
  ok: 'completo',
  stopped: 'cortado a mano',
  interrupted: 'interrumpido: apagaron la salida',
  guard: 'lo cerró el guardián de la placa',
  restart: 'cortado por un reinicio de la placa',
};

const flow = (lph: number) => number(lph % 1 === 0 ? 0 : 1).format(lph);

function whenText(at: number): string {
  const date = new Date(at * 1000);
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(new Date()) - day(date)) / 86400000);
  const time = date.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
  if (days === 0) return `hoy a las ${time}`;
  if (days === 1) return `ayer a las ${time}`;
  return `el ${date.toLocaleDateString('es-AR', { day: 'numeric', month: 'numeric' })} a las ${time}`;
}

// "a las 14:32": cuándo termina un riego que arranca ahora
function endsAt(seconds: number): string {
  const end = new Date(Date.now() + seconds * 1000);
  return `a las ${end.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false })}`;
}

// Lo que se cargó la última vez, por placa
function loadForm(deviceId: string): { mode: Mode; ml: string; min: string; sec: string } {
  const fallback = { mode: 'ml' as Mode, ml: '250', min: '3', sec: '45' };
  if (typeof window === 'undefined') return fallback;
  try {
    const saved = JSON.parse(window.localStorage.getItem(`ppc.riego.${deviceId}`) ?? 'null');
    return saved && typeof saved === 'object' ? { ...fallback, ...saved } : fallback;
  } catch {
    return fallback;
  }
}

export const IrrigationPanel: React.FC<IrrigationPanelProps> = ({ deviceId, deviceName, irrigation, outputOn, online, write, refresh }) => {
  const { lph, drippers } = irrigation;
  const active = irrigation.total > 0;

  const [form, setForm] = useState(() => loadForm(deviceId));
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [editing, setEditing] = useState(false);
  const [settings, setSettings] = useState({ lph: '', drippers: '' });
  const busyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(`ppc.riego.${deviceId}`, JSON.stringify(form));
    } catch { /* sin almacenamiento: no pasa nada */ }
  }, [deviceId, form]);

  // ── Lo que se va a regar ────────────────────────────────────────────────────
  const ml = parseNumber(form.ml);
  const minutes = form.min.trim() === '' ? 0 : parseNumber(form.min);
  const secs = form.sec.trim() === '' ? 0 : parseNumber(form.sec);
  const seconds = form.mode === 'ml'
    ? (ml > 0 ? secondsForMl(ml, lph) : NaN)
    : (Number.isInteger(minutes) && Number.isInteger(secs) && minutes >= 0 && secs >= 0 ? minutes * 60 + secs : NaN);
  const perPlant = form.mode === 'ml' ? ml : mlForSeconds(seconds, lph);
  const tooLong = seconds > MAX_SECONDS;
  const valid = Number.isFinite(seconds) && seconds >= 1 && !tooLong;
  const manualOn = outputOn && !active;

  // ── Órdenes ─────────────────────────────────────────────────────────────────
  const settle = useCallback(() => {
    if (busyTimer.current) clearTimeout(busyTimer.current);
    busyTimer.current = null;
    setBusy(null);
  }, []);

  const send = useCallback(async (kind: Exclude<Busy, null>, writes: Array<[string, unknown]>, failure: string) => {
    setError(null);
    setBusy(kind);
    for (const [name, value] of writes) {
      const result = await write(name, value);
      if (!result.ok) {
        settle();
        setError(result.error);
        return;
      }
    }
    if (busyTimer.current) clearTimeout(busyTimer.current);
    busyTimer.current = setTimeout(() => {
      busyTimer.current = null;
      setBusy(null);
      setError(failure);
    }, CONFIRM_TIMEOUT_MS);
  }, [write, settle]);

  useEffect(() => () => {
    if (busyTimer.current) clearTimeout(busyTimer.current);
  }, []);

  // La placa confirma cambiando sus datos
  const settingsTarget = useRef<{ lph: number; drippers: number } | null>(null);
  useEffect(() => {
    if (busy === 'start' && active) settle();
    if (busy === 'stop' && !active) settle();
    if (busy === 'config' && settingsTarget.current
        && Math.abs(lph - settingsTarget.current.lph) < 0.001 && drippers === settingsTarget.current.drippers) {
      settle();
      setEditing(false);
    }
  }, [busy, active, lph, drippers, settle]);

  // Con una orden sin confirmar o un riego en curso, leer seguido
  useEffect(() => {
    if (!busy && !active) return;
    const id = setInterval(refresh, busy ? 1000 : 2000);
    return () => clearInterval(id);
  }, [busy, active, refresh]);

  const start = () => {
    setConfirming(false);
    send('start',
      [form.mode === 'ml' ? ['irrigation0Ml', ml] : ['irrigation0Seconds', seconds]],
      'La placa no arrancó el riego. Fijate que la salida 1 no esté encendida a mano y probá de nuevo.');
  };

  const stop = () => send('stop', [['irrigation0Seconds', 0]], 'La placa no confirmó el corte. Probá de nuevo.');

  const openSettings = () => {
    setSettings({ lph: flow(lph), drippers: String(drippers) });
    setError(null);
    setEditing(true);
  };

  const newLph = parseNumber(settings.lph);
  const newDrippers = parseNumber(settings.drippers);
  const settingsValid = newLph >= MIN_LPH && newLph <= MAX_LPH
    && Number.isInteger(newDrippers) && newDrippers >= 1 && newDrippers <= MAX_DRIPPERS;

  const saveSettings = () => {
    const writes: Array<[string, unknown]> = [];
    if (Math.abs(newLph - lph) >= 0.001) writes.push(['irrigation0Lph', newLph]);
    if (newDrippers !== drippers) writes.push(['irrigation0Drippers', newDrippers]);
    if (writes.length === 0) {
      setEditing(false);
      return;
    }
    settingsTarget.current = { lph: newLph, drippers: newDrippers };
    send('config', writes, 'La placa no confirmó los ajustes. Probá de nuevo.');
  };

  // ── Cuenta regresiva ────────────────────────────────────────────────────────
  // La placa informa "faltan N s" cada pocos segundos; entre un aviso y otro la
  // cuenta sigue acá. Si el reloj de esta máquina y el de la nube coinciden se
  // descuenta lo que tardó en llegar el aviso; si no, se cuenta desde que llegó.
  const sample = useRef({ remaining: 0, at: 0, local: 0 });
  if (sample.current.remaining !== irrigation.remaining || sample.current.at !== (irrigation.remainingAt ?? 0)) {
    const age = irrigation.remainingAt ? Date.now() - irrigation.remainingAt : 0;
    sample.current = {
      remaining: irrigation.remaining,
      at: irrigation.remainingAt ?? 0,
      local: Date.now() - (age >= 0 && age <= 8000 ? age : 0),
    };
  }
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [active]);

  const remaining = active
    ? Math.min(irrigation.total, Math.max(0, irrigation.remaining - (now - sample.current.local) / 1000))
    : 0;
  const elapsed = irrigation.total - remaining;
  // Sin conexión, el último dato dice "regando" para siempre: pasado el
  // tiempo del pulso se da por terminado (la placa lo cierra sola)
  const watering = active && (online || remaining > 0);

  const title = `Riego · canal ${irrigation.channel + 1}`;
  const aside = `Goteros de ${flow(lph)} L/h${drippers > 1 ? ` × ${drippers}` : ''}`;

  if (watering) {
    const doneMl = mlForSeconds(elapsed, lph);
    const goalMl = mlForSeconds(irrigation.total, lph);
    return (
      <Panel title={title} aside={aside}>
        <div className="rounded-lg bg-mist px-4 py-4">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 text-[13px] text-ink-soft">
                <span className="relative flex size-2.5" aria-hidden>
                  <span className="absolute inset-0 animate-ping rounded-full bg-online opacity-40 motion-reduce:hidden" />
                  <span className="relative size-2.5 rounded-full bg-online" />
                </span>
                {remaining > 0 ? 'Regando · faltan' : 'Terminando…'}
              </div>
              <div
                role="timer"
                aria-label={`Faltan ${formatDuration(remaining)}`}
                className="mt-1 font-mono text-[44px] font-bold leading-none tabular-nums"
              >
                {formatClock(remaining)}
              </div>
            </div>
            <button type="button" onClick={stop} disabled={!online || busy !== null} className="btn btn-danger">
              {busy === 'stop' ? 'Cortando…' : 'Cortar riego'}
            </button>
          </div>
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={irrigation.total}
            aria-valuenow={Math.round(elapsed)}
            aria-label="Avance del riego"
            className="mt-4 h-2 overflow-hidden rounded-full bg-ink/10"
          >
            <div
              className="h-full rounded-full bg-online transition-[width] duration-300 ease-linear"
              style={{ width: `${Math.min(100, (elapsed / irrigation.total) * 100)}%` }}
            />
          </div>
          <p className="mt-3 text-[15px]">
            <b className="font-semibold tabular-nums">{formatVolume(doneMl)}</b>{' '}
            <span className="text-ink-soft">de {formatVolume(goalMl)} por planta</span>
            {drippers > 1 && (
              <span className="text-ink-soft"> · {formatVolume(doneMl * drippers)} de {formatVolume(goalMl * drippers)} en total</span>
            )}
          </p>
        </div>
        {!online && (
          <p className="mt-3 text-[14px] leading-relaxed text-ink-soft">
            <b className="font-semibold text-ink">La placa está sin conexión.</b> El riego sigue en la placa y se corta solo al terminar el tiempo.
          </p>
        )}
        {error && <p role="alert" className="mt-3 text-[14px] font-medium text-danger">{error}</p>}
      </Panel>
    );
  }

  const inputClass =
    'h-11 rounded-lg border-[1.5px] border-ink/20 bg-white px-3 text-right font-mono text-[18px] tabular-nums outline-none transition-colors focus:border-cobalt disabled:opacity-60';

  return (
    <Panel title={title} aside={aside}>
      {!online && (
        <p className="mb-3 rounded-lg bg-mist px-4 py-3 text-[14px] leading-relaxed text-ink-soft">
          <b className="font-semibold text-ink">La placa está sin conexión.</b> No se puede regar desde acá hasta que vuelva.
        </p>
      )}

      <div role="radiogroup" aria-label="Cómo cargar el riego" className="inline-flex rounded-lg border-[1.5px] border-ink/15 p-0.5">
        {([['ml', 'Por cantidad'], ['time', 'Por tiempo']] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={form.mode === value}
            onClick={() => { setForm((f) => ({ ...f, mode: value })); setConfirming(false); setError(null); }}
            className={`min-h-9 rounded-md px-3.5 text-[14px] font-semibold transition-colors duration-150 ${
              form.mode === value ? 'bg-ink text-white' : 'text-ink-soft hover:text-ink'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2">
        {form.mode === 'ml' ? (
          <label className="flex items-center gap-2 text-[15px]">
            <input
              inputMode="decimal"
              value={form.ml}
              onChange={(e) => { setForm((f) => ({ ...f, ml: e.target.value })); setConfirming(false); }}
              aria-label="Cantidad por planta, en mililitros"
              className={`${inputClass} w-28`}
            />
            <span>mL por planta</span>
          </label>
        ) : (
          <div className="flex items-center gap-2 text-[15px]">
            <input
              inputMode="numeric"
              value={form.min}
              onChange={(e) => { setForm((f) => ({ ...f, min: e.target.value })); setConfirming(false); }}
              aria-label="Minutos"
              className={`${inputClass} w-20`}
            />
            <span>min</span>
            <input
              inputMode="numeric"
              value={form.sec}
              onChange={(e) => { setForm((f) => ({ ...f, sec: e.target.value })); setConfirming(false); }}
              aria-label="Segundos"
              className={`${inputClass} w-20`}
            />
            <span>s</span>
          </div>
        )}
      </div>

      <p className="mt-3 min-h-[1.5em] text-[15px]" aria-live="polite">
        {tooLong ? (
          <span className="font-medium text-danger">
            Lo máximo por pulso son 60 minutos ({formatVolume(mlForSeconds(MAX_SECONDS, lph))} por planta con estos goteros).
          </span>
        ) : valid ? (
          <>
            <span className="text-ink-soft">Son</span>{' '}
            <b className="font-semibold">{form.mode === 'ml' ? `${formatDuration(seconds)} de riego` : `${formatVolume(perPlant)} por planta`}</b>
            {drippers > 1 && <span className="text-ink-soft"> · {formatVolume(perPlant * drippers)} en total</span>}
          </>
        ) : (
          <span className="text-ink-soft">
            {form.mode === 'ml' ? 'Cargá cuántos mL querés darle a cada planta.' : 'Cargá cuánto tiempo querés regar.'}
          </span>
        )}
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => { setError(null); setConfirming(true); }}
          disabled={!valid || !online || manualOn || busy !== null}
          className="btn btn-primary min-w-32"
        >
          {busy === 'start' ? 'Enviando…' : 'Regar'}
        </button>
      </div>

      {/* Siempre se confirma antes de abrir la válvula, con lo que se va a regar */}
      <ConfirmDialog
        open={confirming && valid}
        title="¿Regar ahora?"
        confirmLabel={`Regar ${formatVolume(perPlant * drippers)}`}
        onConfirm={start}
        onCancel={() => setConfirming(false)}
      >
        <dl className="divide-y divide-line rounded-xl border border-line">
          {([
            ['Placa', `${deviceName} · canal ${irrigation.channel + 1}`],
            ['Por planta', formatVolume(perPlant)],
            ['Goteros', `${drippers} de ${flow(lph)} L/h`],
            ['Total estimado', formatVolume(perPlant * drippers)],
            ['Duración', `${formatDuration(seconds)} · termina ${endsAt(seconds)}`],
          ] as const).map(([label, text]) => (
            <div key={label} className="flex items-baseline justify-between gap-4 px-4 py-2.5">
              <dt className="shrink-0 text-[14px] text-ink-soft">{label}</dt>
              <dd className={`text-right tabular-nums ${label === 'Total estimado' ? 'text-[18px] font-bold' : 'font-semibold'}`}>
                {text}
              </dd>
            </div>
          ))}
        </dl>
        {seconds > LONG_PULSE_SECONDS && (
          <p className="mt-3 rounded-lg bg-signal/25 px-3 py-2 text-[14px] font-medium">
            Es un riego largo: más de 10 minutos con la válvula abierta.
          </p>
        )}
        {drippers === 1 && (
          <p className="mt-3 rounded-lg bg-mist px-3 py-2 text-[14px] text-ink-soft">
            El canal tiene cargado <b className="font-semibold text-ink">1 solo gotero</b>. Si hay más, el total real
            es mayor: cambialo abajo, en «Goteros».
          </p>
        )}
        <p className="mt-3 text-[14px] text-ink-soft">
          La cantidad es estimada por el caudal de los goteros. Podés cortar el riego cuando quieras.
        </p>
      </ConfirmDialog>

      {manualOn && (
        <p className="mt-3 text-[14px] leading-relaxed text-ink-soft">
          La salida {irrigation.channel + 1} está encendida a mano. Apagala en «Salidas» para regar por pulso.
        </p>
      )}
      {error && <p role="alert" className="mt-3 text-[14px] font-medium text-danger">{error}</p>}

      <div className="mt-5 border-t border-line pt-4 text-[14px]">
        {editing ? (
          <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
            <label className="block">
              <span className="mb-1 block text-[13px] text-ink-soft">Caudal de cada gotero</span>
              <span className="flex items-center gap-2">
                <input
                  inputMode="decimal"
                  value={settings.lph}
                  onChange={(e) => setSettings((s) => ({ ...s, lph: e.target.value }))}
                  className={`${inputClass} h-10 w-24 text-[16px]`}
                />
                L/h
              </span>
            </label>
            <label className="block">
              <span className="mb-1 block text-[13px] text-ink-soft">Goteros del canal</span>
              <input
                inputMode="numeric"
                value={settings.drippers}
                onChange={(e) => setSettings((s) => ({ ...s, drippers: e.target.value }))}
                className={`${inputClass} h-10 w-24 text-[16px]`}
              />
            </label>
            <div className="flex gap-2">
              <button type="button" onClick={saveSettings} disabled={!settingsValid || !online || busy !== null} className="btn btn-primary btn-sm">
                {busy === 'config' ? 'Guardando…' : 'Guardar'}
              </button>
              <button type="button" onClick={() => { setEditing(false); setError(null); }} disabled={busy === 'config'} className="btn btn-secondary btn-sm">
                Cancelar
              </button>
            </div>
            {!settingsValid && (
              <p className="basis-full text-[13px] text-danger">
                El caudal va de 0,1 a 100 L/h y los goteros de 1 a 1000.
              </p>
            )}
          </div>
        ) : (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-ink-soft">
            <span>
              Goteros de <b className="font-semibold text-ink">{flow(lph)} L/h</b>
              {drippers > 1 ? <> × <b className="font-semibold text-ink">{drippers}</b></> : ' · 1 gotero cargado'}
              <span> · la cantidad es estimada</span>
            </span>
            <button type="button" onClick={openSettings} disabled={!online} className="font-semibold text-cobalt underline-offset-2 hover:underline disabled:opacity-50">
              Cambiar
            </button>
          </p>
        )}

        {irrigation.last && (
          <p className="mt-3 text-ink-soft">
            <span className="text-ink">Último riego</span>
            {irrigation.last.at ? ` ${whenText(irrigation.last.at)}` : ''}:{' '}
            {irrigation.last.elapsed >= irrigation.last.planned
              ? `${formatVolume(mlForSeconds(irrigation.last.elapsed, lph))} por planta en ${formatDuration(irrigation.last.elapsed)}`
              : `${formatDuration(irrigation.last.elapsed)} de ${formatDuration(irrigation.last.planned)} (${formatVolume(mlForSeconds(irrigation.last.elapsed, lph))} por planta)`}
            {' · '}{resultText[irrigation.last.result]}
          </p>
        )}
      </div>
    </Panel>
  );
};
