import { useEffect, useRef, useState } from 'preact/hooks';
import { IrrigationReply, IrrigationState, PpcApi } from '../api/PpcApi';
import {
  MAX_DRIPPERS, MAX_LPH, MIN_LPH,
  formatClock, formatDuration, formatVolume, mlForSeconds, parseNumber, secondsForMl,
} from '../lib/irrigation';
import Card from './Card';
import Modal from './Modal';

// Riego por pulsos del canal 1: por cantidad (mL por planta) o por tiempo.
// La cuenta la lleva la placa; acá sólo se muestra y se piden las órdenes.

interface IrrigationCardProps {
  state: IrrigationState;
  // La salida del canal está encendida (por el pulso o a mano)
  outputOn: boolean;
  // Cada orden devuelve el estado nuevo de la placa
  onState: (state: IrrigationState) => void;
}

type Mode = 'ml' | 'time';
type Busy = 'start' | 'stop' | 'config' | null;

// Pulsos más largos que esto llevan un aviso en la confirmación
const LONG_PULSE_SECONDS = 600;
const STORAGE_KEY = 'ppc.riego';

const RESULT_TEXT: Record<IrrigationState['last']['result'], string> = {
  none: '',
  ok: 'completo',
  stopped: 'cortado a mano',
  interrupted: 'interrumpido: apagaron la salida',
  guard: 'lo cerró el guardián de la placa',
  restart: 'cortado por un reinicio de la placa',
};

// Quién pidió el riego (lo informa el firmware 1.5 en adelante)
const SOURCE_TEXT = { manual: 'a mano', schedule: 'programado' } as const;

const flow = (lph: number) =>
  new Intl.NumberFormat('es-AR', { maximumFractionDigits: 1 }).format(lph);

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

function loadForm(): { mode: Mode; ml: string; min: string; sec: string } {
  const fallback = { mode: 'ml' as Mode, ml: '250', min: '3', sec: '45' };
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    return saved && typeof saved === 'object' ? { ...fallback, ...saved } : fallback;
  } catch {
    return fallback;
  }
}

const INPUT =
  'h-11 rounded-lg border border-gray-300 bg-white px-3 text-right font-mono text-lg tabular-nums outline-none focus:border-blue-500 dark:border-gray-600 dark:bg-gray-900';
const PRIMARY =
  'min-h-[44px] rounded-lg bg-blue-600 px-5 font-semibold text-white transition-transform active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50';
const SECONDARY =
  'min-h-[44px] rounded-lg border border-gray-300 px-5 font-semibold transition-transform active:scale-[0.97] disabled:opacity-50 dark:border-gray-600';
const SOFT = 'text-gray-500 dark:text-gray-400';

export default function IrrigationCard({ state, outputOn, onState }: IrrigationCardProps) {
  const { lph, drippers, active } = state;
  const [form, setForm] = useState(loadForm);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [editing, setEditing] = useState(false);
  const [settings, setSettings] = useState({ lph: '', drippers: '' });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(form));
    } catch { /* sin almacenamiento: no pasa nada */ }
  }, [form]);

  // ── Lo que se va a regar ────────────────────────────────────────────────────
  const ml = parseNumber(form.ml);
  const minutes = form.min.trim() === '' ? 0 : parseNumber(form.min);
  const secs = form.sec.trim() === '' ? 0 : parseNumber(form.sec);
  const seconds = form.mode === 'ml'
    ? (ml > 0 ? secondsForMl(ml, lph) : NaN)
    : (Number.isInteger(minutes) && Number.isInteger(secs) && minutes >= 0 && secs >= 0 ? minutes * 60 + secs : NaN);
  const perPlant = form.mode === 'ml' ? ml : mlForSeconds(seconds, lph);
  const tooLong = seconds > state.maxSeconds;
  const valid = Number.isFinite(seconds) && seconds >= 1 && !tooLong;
  const manualOn = outputOn && !active;

  // ── Órdenes ─────────────────────────────────────────────────────────────────
  const order = async (kind: Exclude<Busy, null>, call: () => Promise<IrrigationReply>, after?: () => void) => {
    setError(null);
    setBusy(kind);
    try {
      const reply = await call();
      onState(reply.irrigation);
      if (reply.success) after?.();
      else setError(reply.message || 'La placa no aceptó la orden.');
    } catch (e) {
      console.error('[Riego]', e);
      setError('No se pudo hablar con la placa. Probá de nuevo.');
    } finally {
      setBusy(null);
    }
  };

  const start = () => {
    setConfirming(false);
    order('start', () => PpcApi.startIrrigation(form.mode === 'ml' ? { ml } : { seconds }));
  };
  const stop = () => order('stop', () => PpcApi.stopIrrigation());

  const newLph = parseNumber(settings.lph);
  const newDrippers = parseNumber(settings.drippers);
  const settingsValid = newLph >= MIN_LPH && newLph <= MAX_LPH
    && Number.isInteger(newDrippers) && newDrippers >= 1 && newDrippers <= MAX_DRIPPERS;
  const saveSettings = () =>
    order('config', () => PpcApi.setIrrigationConfig({ lph: newLph, drippers: newDrippers }), () => setEditing(false));

  // ── Cuenta regresiva ────────────────────────────────────────────────────────
  // La placa dice cuánto falta en cada lectura; entre una y otra se cuenta acá
  const sample = useRef({ remaining: -1, total: -1, at: 0 });
  if (sample.current.remaining !== state.remaining || sample.current.total !== state.total) {
    sample.current = { remaining: state.remaining, total: state.total, at: Date.now() };
  }
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [active]);

  const remaining = active ? Math.min(state.total, Math.max(0, state.remaining - (now - sample.current.at) / 1000)) : 0;
  const elapsed = state.total - remaining;
  const aside = (
    <span className={`text-sm font-normal ${SOFT}`}>
      Canal {state.channel + 1} · goteros de {flow(lph)} L/h{drippers > 1 ? ` × ${drippers}` : ''}
    </span>
  );

  if (active) {
    const doneMl = mlForSeconds(elapsed, lph);
    const goalMl = mlForSeconds(state.total, lph);
    return (
      <Card title="Riego" icon="droplet" className="" rightContent={aside}>
        <div className="p-4">
          <div className="rounded-lg bg-gray-100 px-4 py-4 dark:bg-gray-900/50">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <div className={`flex items-center gap-2 text-sm ${SOFT}`}>
                  <span aria-hidden className="h-2.5 w-2.5 animate-pulse rounded-full bg-green-500" />
                  {remaining > 0 ? 'Regando · faltan' : 'Terminando…'}
                </div>
                <div role="timer" className="mt-1 font-mono text-5xl font-bold leading-none tabular-nums">
                  {formatClock(remaining)}
                </div>
              </div>
              <button
                type="button"
                onClick={stop}
                disabled={busy !== null}
                className="min-h-[44px] rounded-lg border border-red-400 px-5 font-semibold text-red-600 transition-transform active:scale-[0.97] disabled:opacity-50 dark:text-red-400"
              >
                {busy === 'stop' ? 'Cortando…' : 'Cortar riego'}
              </button>
            </div>
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={state.total}
              aria-valuenow={Math.round(elapsed)}
              aria-label="Avance del riego"
              className="mt-4 h-2 overflow-hidden rounded-full bg-gray-300 dark:bg-gray-700"
            >
              <div
                className="h-full rounded-full bg-green-500 transition-[width] duration-300 ease-linear"
                style={{ width: `${Math.min(100, (elapsed / state.total) * 100)}%` }}
              />
            </div>
            <p className="mt-3">
              <b className="tabular-nums">{formatVolume(doneMl)}</b>{' '}
              <span className={SOFT}>de {formatVolume(goalMl)} por planta</span>
              {drippers > 1 && (
                <span className={SOFT}> · {formatVolume(doneMl * drippers)} de {formatVolume(goalMl * drippers)} en total</span>
              )}
            </p>
          </div>
          {error && <p role="alert" className="mt-3 text-sm font-medium text-red-600 dark:text-red-400">{error}</p>}
        </div>
      </Card>
    );
  }

  return (
    <Card title="Riego" icon="droplet" className="" rightContent={aside}>
      <div className="p-4">
        <div role="radiogroup" aria-label="Cómo cargar el riego" className="inline-flex rounded-lg border border-gray-300 p-0.5 dark:border-gray-600">
          {([['ml', 'Por cantidad'], ['time', 'Por tiempo']] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={form.mode === value}
              onClick={() => { setForm((f) => ({ ...f, mode: value })); setConfirming(false); setError(null); }}
              className={`min-h-[36px] rounded-md px-3.5 text-sm font-semibold transition-colors ${
                form.mode === value ? 'bg-blue-600 text-white' : SOFT
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          {form.mode === 'ml' ? (
            <>
              <input
                inputMode="decimal"
                value={form.ml}
                onInput={(e) => { setForm((f) => ({ ...f, ml: (e.target as HTMLInputElement).value })); setConfirming(false); }}
                aria-label="Cantidad por planta, en mililitros"
                className={`${INPUT} w-28`}
              />
              <span>mL por planta</span>
            </>
          ) : (
            <>
              <input
                inputMode="numeric"
                value={form.min}
                onInput={(e) => { setForm((f) => ({ ...f, min: (e.target as HTMLInputElement).value })); setConfirming(false); }}
                aria-label="Minutos"
                className={`${INPUT} w-20`}
              />
              <span>min</span>
              <input
                inputMode="numeric"
                value={form.sec}
                onInput={(e) => { setForm((f) => ({ ...f, sec: (e.target as HTMLInputElement).value })); setConfirming(false); }}
                aria-label="Segundos"
                className={`${INPUT} w-20`}
              />
              <span>s</span>
            </>
          )}
        </div>

        <p className="mt-3 min-h-[1.5em]" aria-live="polite">
          {tooLong ? (
            <span className="font-medium text-red-600 dark:text-red-400">
              Lo máximo por pulso son {formatDuration(state.maxSeconds)} ({formatVolume(mlForSeconds(state.maxSeconds, lph))} por planta con estos goteros).
            </span>
          ) : valid ? (
            <>
              <span className={SOFT}>Son </span>
              <b>{form.mode === 'ml' ? `${formatDuration(seconds)} de riego` : `${formatVolume(perPlant)} por planta`}</b>
              {drippers > 1 && <span className={SOFT}> · {formatVolume(perPlant * drippers)} en total</span>}
            </>
          ) : (
            <span className={SOFT}>
              {form.mode === 'ml' ? 'Cargá cuántos mL querés darle a cada planta.' : 'Cargá cuánto tiempo querés regar.'}
            </span>
          )}
        </p>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => setConfirming(true)}
            disabled={!valid || manualOn || busy !== null}
            className={`${PRIMARY} min-w-[8rem]`}
          >
            {busy === 'start' ? 'Enviando…' : 'Regar'}
          </button>
        </div>

        {/* Siempre se confirma antes de abrir la válvula, con lo que se va a regar */}
        <Modal
          title="¿Regar ahora?"
          open={confirming && valid}
          onClose={() => setConfirming(false)}
          actions={
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" onClick={() => setConfirming(false)} className={SECONDARY}>Cancelar</button>
              <button type="button" onClick={start} disabled={busy !== null} className={PRIMARY}>
                Regar {formatVolume(perPlant * drippers)}
              </button>
            </div>
          }
        >
          <dl className="divide-y divide-gray-200 rounded-lg border border-gray-200 dark:divide-gray-600 dark:border-gray-600">
            {([
              ['Canal', String(state.channel + 1)],
              ['Por planta', formatVolume(perPlant)],
              ['Goteros', `${drippers} de ${flow(lph)} L/h`],
              ['Total estimado', formatVolume(perPlant * drippers)],
              ['Duración', `${formatDuration(seconds)} · termina ${endsAt(seconds)}`],
            ] as const).map(([label, text]) => (
              <div key={label} className="flex items-baseline justify-between gap-4 px-4 py-2.5">
                <dt className={`shrink-0 text-sm ${SOFT}`}>{label}</dt>
                <dd className={`text-right tabular-nums ${label === 'Total estimado' ? 'text-lg font-bold' : 'font-semibold'}`}>{text}</dd>
              </div>
            ))}
          </dl>
          {seconds > LONG_PULSE_SECONDS && (
            <p className="rounded-lg bg-yellow-100 px-3 py-2 text-sm font-medium text-gray-900">
              Es un riego largo: más de 10 minutos con la válvula abierta.
            </p>
          )}
          {drippers === 1 && (
            <p className={`text-sm ${SOFT}`}>
              El canal tiene cargado <b className="text-gray-800 dark:text-white">1 solo gotero</b>. Si hay más, el total
              real es mayor: cambialo abajo, en «Goteros».
            </p>
          )}
          <p className={`text-sm ${SOFT}`}>
            La cantidad es estimada por el caudal de los goteros. Podés cortar el riego cuando quieras.
          </p>
        </Modal>

        {manualOn && (
          <p className={`mt-3 text-sm ${SOFT}`}>
            La salida {state.channel + 1} está encendida, sin tiempo de corte. Apagala en «Salidas» para regar por pulso.
          </p>
        )}
        {error && <p role="alert" className="mt-3 text-sm font-medium text-red-600 dark:text-red-400">{error}</p>}

        <div className="mt-5 border-t border-gray-200 pt-4 text-sm dark:border-gray-700">
          {editing ? (
            <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
              <label className="block">
                <span className={`mb-1 block ${SOFT}`}>Caudal de cada gotero</span>
                <span className="flex items-center gap-2">
                  <input
                    inputMode="decimal"
                    value={settings.lph}
                    onInput={(e) => setSettings((s) => ({ ...s, lph: (e.target as HTMLInputElement).value }))}
                    className={`${INPUT} h-10 w-24 text-base`}
                  />
                  L/h
                </span>
              </label>
              <label className="block">
                <span className={`mb-1 block ${SOFT}`}>Goteros del canal</span>
                <input
                  inputMode="numeric"
                  value={settings.drippers}
                  onInput={(e) => setSettings((s) => ({ ...s, drippers: (e.target as HTMLInputElement).value }))}
                  className={`${INPUT} h-10 w-24 text-base`}
                />
              </label>
              <div className="flex gap-2">
                <button type="button" onClick={saveSettings} disabled={!settingsValid || busy !== null} className={`${PRIMARY} min-h-[40px] px-4`}>
                  {busy === 'config' ? 'Guardando…' : 'Guardar'}
                </button>
                <button type="button" onClick={() => { setEditing(false); setError(null); }} className={`${SECONDARY} min-h-[40px] px-4`}>
                  Cancelar
                </button>
              </div>
              {!settingsValid && (
                <p className="basis-full text-red-600 dark:text-red-400">El caudal va de 0,1 a 100 L/h y los goteros de 1 a 1000.</p>
              )}
            </div>
          ) : (
            <p className={`flex flex-wrap items-center gap-x-3 gap-y-1 ${SOFT}`}>
              <span>
                Goteros de <b className="text-gray-800 dark:text-white">{flow(lph)} L/h</b>
                {drippers > 1 ? <> × <b className="text-gray-800 dark:text-white">{drippers}</b></> : ' · 1 gotero cargado'}
                {' · la cantidad es estimada'}
              </span>
              <button
                type="button"
                onClick={() => { setSettings({ lph: flow(lph), drippers: String(drippers) }); setError(null); setEditing(true); }}
                className="font-semibold text-blue-600 dark:text-blue-400"
              >
                Cambiar
              </button>
            </p>
          )}

          {state.last.result !== 'none' && (
            <p className={`mt-3 ${SOFT}`}>
              <span className="text-gray-800 dark:text-white">Último riego</span>
              {state.last.at ? ` ${whenText(state.last.at)}` : ''}
              {state.last.source ? `, ${SOURCE_TEXT[state.last.source]}` : ''}:{' '}
              {state.last.elapsed >= state.last.planned
                ? `${formatVolume(mlForSeconds(state.last.elapsed, lph))} por planta en ${formatDuration(state.last.elapsed)}`
                : `${formatDuration(state.last.elapsed)} de ${formatDuration(state.last.planned)} (${formatVolume(mlForSeconds(state.last.elapsed, lph))} por planta)`}
              {' · '}{RESULT_TEXT[state.last.result]}
            </p>
          )}
        </div>
      </div>
    </Card>
  );
}
