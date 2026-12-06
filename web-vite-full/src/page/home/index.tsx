import { useEffect, useRef, useState } from 'preact/hooks';
import { ComponentChildren } from 'preact';
import { AlarmInfo, DigitalOutputState, HttpError, IrrigationState, PpcApi, TempReadings, ThmReadings } from '../../api/PpcApi';
import { ConnectionState, ConnectionStatus } from '../../constants';
import Card from '../../components/Card';
import IrrigationCard from '../../components/IrrigationCard';
import { FontAwesomeIcon } from '../../components/FontAwesomeIcon';
import { describeDays } from '../../lib/days';

// Inicio: todo lo de la placa en una pantalla, como el detalle del portal.
// Cada módulo aparece sólo si la placa lo tiene (si no, su lectura da 404).

const POLL_INTERVAL = 5000;         // salidas y sensores
const WATERING_INTERVAL = 2000;     // con un riego en curso, más seguido
const SLOW_INTERVAL = 60000;        // Wi-Fi, hora y horarios

const ABSENT = 'absent' as const;
// undefined mientras carga, ABSENT si la placa no tiene el módulo
type Maybe<T> = T | typeof ABSENT | undefined;

const STAGES: Record<string, { label: string; danger: boolean }> = {
  DangerLow: { label: 'Peligro: VPD muy bajo', danger: true },
  PropagationEarlyVeg: { label: 'Propagación / vegetativo temprano', danger: false },
  LateVeg: { label: 'Vegetativo tardío', danger: false },
  EarlyFlower: { label: 'Floración temprana', danger: false },
  MidLateFlower: { label: 'Floración media / tardía', danger: false },
  DangerHigh: { label: 'Peligro: VPD muy alto', danger: true },
};

const fmt = (digits: number) =>
  new Intl.NumberFormat('es-AR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const pad = (n: number) => n.toString().padStart(2, '0');

const formatClock = (ms: number) => {
  const d = new Date(ms);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

async function readModule<T>(read: () => Promise<T>): Promise<T | typeof ABSENT> {
  try {
    return await read();
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) return ABSENT;
    throw e;
  }
}

const Aside = ({ children }: { children: ComponentChildren }) => (
  <span className="text-sm font-normal text-gray-500 dark:text-gray-400">{children}</span>
);

const Reading = ({ label, value, unit, className = '' }: { label: string; value: string; unit: string; className?: string }) => (
  <div className={`min-w-0 rounded-lg bg-gray-100 px-4 py-3 dark:bg-gray-900/50 ${className}`}>
    <div className="text-sm text-gray-500 dark:text-gray-400">{label}</div>
    <div className="mt-1 whitespace-nowrap text-3xl font-semibold leading-none tabular-nums">
      {value}
      <span className="ml-1 text-base font-medium text-gray-500 dark:text-gray-400">{unit}</span>
    </div>
  </div>
);

const SensorError = () => (
  <p className="flex items-center gap-2 p-4 text-sm text-red-600 dark:text-red-400">
    <FontAwesomeIcon icon="triangle-exclamation" className="shrink-0" />
    El sensor no está dando lecturas. Revisá que esté bien conectado a la placa.
  </p>
);

interface OutputSwitchProps {
  output: DigitalOutputState;
  pending: boolean;
  failure?: string;
  onToggle: () => void;
}

const OutputSwitch = ({ output, pending, failure, onToggle }: OutputSwitchProps) => (
  <button
    type="button"
    role="switch"
    aria-checked={output.state}
    aria-busy={pending}
    disabled={pending}
    onClick={onToggle}
    className={`flex min-h-[60px] items-center justify-between gap-3 rounded-lg border px-4 py-3 text-left transition-[border-color,transform] duration-150 hover:border-gray-400 active:scale-[0.98] disabled:cursor-wait dark:hover:border-gray-500 ${
      failure ? 'border-red-400 dark:border-red-500' : 'border-gray-200 dark:border-gray-700'
    }`}
  >
    <span className="min-w-0">
      <span className="block font-semibold">Salida {output.id + 1}</span>
      <span className="block text-sm text-gray-500 dark:text-gray-400">
        {pending ? 'Enviando…' : output.state ? 'Encendida' : 'Apagada'}
      </span>
      {failure && (
        <span role="alert" className="mt-0.5 block text-sm font-medium text-red-600 dark:text-red-400">
          {failure}
        </span>
      )}
    </span>
    <span
      aria-hidden
      className={`relative h-7 w-12 shrink-0 rounded-full transition-colors duration-200 ${
        output.state ? 'bg-green-600' : 'bg-gray-300 dark:bg-gray-600'
      } ${pending ? 'animate-pulse' : ''}`}
    >
      <span
        className={`absolute left-1 top-1 h-5 w-5 rounded-full bg-white shadow-sm transition-transform duration-200 ease-out ${
          output.state ? 'translate-x-5' : ''
        }`}
      />
    </span>
  </button>
);

export default function Home() {
  const [outputs, setOutputs] = useState<Maybe<DigitalOutputState[]>>(undefined);
  const [thm, setThm] = useState<Maybe<ThmReadings>>(undefined);
  const [probe, setProbe] = useState<Maybe<TempReadings>>(undefined);
  const [irrigation, setIrrigation] = useState<Maybe<IrrigationState>>(undefined);
  const [alarms, setAlarms] = useState<AlarmInfo[]>([]);
  const [wifi, setWifi] = useState<ConnectionStatus | null>(null);
  const [clockMs, setClockMs] = useState<number | null>(null);
  const [unreachable, setUnreachable] = useState(false);
  const [pending, setPending] = useState<ReadonlySet<number>>(new Set());
  const [outputErrors, setOutputErrors] = useState<ReadonlyMap<number, string>>(new Map());

  // Órdenes en curso: mientras tanto, la lectura periódica no pisa las salidas
  const pendingRef = useRef(0);
  // Módulos que la placa no tiene: no se vuelven a pedir
  const absentRef = useRef({ outputs: false, thm: false, probe: false, irrigation: false });
  // Hay un riego en curso: la lectura periódica va más seguido
  const wateringRef = useRef(false);

  // De a un pedido por vez: la placa atiende pocas conexiones juntas
  const poll = async () => {
    const absent = absentRef.current;
    try {
      if (!absent.outputs) {
        const out = await readModule(PpcApi.getOutputs);
        absent.outputs = out === ABSENT;
        if (pendingRef.current === 0) setOutputs(out);
      }
      if (!absent.irrigation) {
        const r = await readModule(PpcApi.getIrrigation);
        absent.irrigation = r === ABSENT;
        wateringRef.current = r !== ABSENT && r.active;
        setIrrigation(r);
      }
      if (!absent.thm) {
        const t = await readModule(PpcApi.getThmReadings);
        absent.thm = t === ABSENT;
        setThm(t);
      }
      if (!absent.probe) {
        const p = await readModule(PpcApi.getTempReadings);
        absent.probe = p === ABSENT;
        setProbe(p);
      }
      setUnreachable(false);
    } catch (e) {
      console.error('[Inicio] lectura:', e);
      setUnreachable(true);
    }
  };

  const syncSlow = async () => {
    try {
      setWifi(await PpcApi.getWifiStatus());
    } catch (e) {
      console.error('[Inicio] Wi-Fi:', e);
    }
    try {
      const r = await PpcApi.getTime();
      const ms = new Date(r.time).getTime();
      setClockMs(isNaN(ms) ? null : ms);  // sin hora válida: "RTC error"
    } catch (e) {
      console.error('[Inicio] hora:', e);
    }
    if (!absentRef.current.outputs) {
      try {
        const list = await PpcApi.getAlarms();
        setAlarms(Array.isArray(list) ? list : []);
      } catch (e) {
        console.error('[Inicio] horarios:', e);
      }
    }
  };

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastSlow = 0;
    const loop = async () => {
      await poll();
      if (Date.now() - lastSlow >= SLOW_INTERVAL) {
        lastSlow = Date.now();
        await syncSlow();
      }
      if (!stopped) timer = setTimeout(loop, wateringRef.current ? WATERING_INTERVAL : POLL_INTERVAL);
    };
    loop();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, []);

  // El reloj avanza solo entre sincronizaciones
  const hasClock = clockMs !== null;
  useEffect(() => {
    if (!hasClock) return;
    const id = setInterval(() => setClockMs((t) => (t === null ? t : t + 1000)), 1000);
    return () => clearInterval(id);
  }, [hasClock]);

  const toggle = async (output: DigitalOutputState) => {
    const id = output.id;
    pendingRef.current++;
    setPending((p) => new Set(p).add(id));
    setOutputErrors((m) => {
      const next = new Map(m);
      next.delete(id);
      return next;
    });
    try {
      const r = await PpcApi.setDigitalOutput(id, !output.state);
      if (!r?.success) throw new Error(r?.message || 'La placa no aceptó la orden.');
      setOutputs((list) => (Array.isArray(list) ? list.map((o) => (o.id === id ? { ...o, state: r.state } : o)) : list));
    } catch (e) {
      console.error('[Inicio] salida', id, e);
      setOutputErrors((m) => new Map(m).set(id, 'No se pudo cambiar. Probá de nuevo.'));
    } finally {
      pendingRef.current--;
      setPending((p) => {
        const next = new Set(p);
        next.delete(id);
        return next;
      });
    }
  };

  const loading = outputs === undefined && thm === undefined && probe === undefined;
  const irrigationActive = irrigation !== undefined && irrigation !== ABSENT && irrigation.active;
  const onCount = Array.isArray(outputs) ? outputs.filter((o) => o.state).length : 0;
  const stage = thm && thm !== ABSENT ? STAGES[thm.stage] : undefined;
  const sortedAlarms = [...alarms].sort((a, b) => a.hour * 60 + a.minute - (b.hour * 60 + b.minute));
  const wifiConnected = wifi?.status === ConnectionState.CONNECTED;

  return (
    <div className="flex flex-col gap-4 text-gray-800 dark:text-white">
      <div className="flex flex-wrap items-end justify-between gap-2 px-1">
        <div className="flex items-center gap-2">
          <FontAwesomeIcon icon="home" />
          <h1 className="text-2xl font-bold">Inicio</h1>
        </div>
        {clockMs !== null && (
          <div className="text-right">
            <div className="text-xs text-gray-500 dark:text-gray-400">Hora de la placa</div>
            <div className="font-mono text-lg tabular-nums">{formatClock(clockMs)}</div>
          </div>
        )}
      </div>

      {wifi && !wifiConnected && (
        <a
          href="/wifi"
          className="flex items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-amber-900 dark:border-amber-700 dark:bg-amber-900/30 dark:text-amber-100"
        >
          <span className="flex items-center gap-3">
            <FontAwesomeIcon icon="wifi" className="shrink-0" />
            <span>
              {wifi.status === ConnectionState.CONNECTING
                ? 'La placa se está conectando al Wi‑Fi…'
                : 'La placa no está conectada a un Wi‑Fi. Sin Wi‑Fi no llega a la nube.'}
            </span>
          </span>
          <span className="whitespace-nowrap font-semibold">Configurar</span>
        </a>
      )}

      {unreachable && (
        <div
          role="alert"
          className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-800 dark:bg-red-900/30 dark:text-red-200"
        >
          No se pudo leer la placa. Se vuelve a intentar sola cada 5 segundos.
        </div>
      )}

      {loading && !unreachable && (
        <div className="flex items-center justify-center gap-3 py-12 text-gray-500 dark:text-gray-400">
          <FontAwesomeIcon icon="circle-notch" className="animate-spin text-2xl text-blue-500" />
          Leyendo la placa…
        </div>
      )}

      {irrigation && irrigation !== ABSENT && (
        <IrrigationCard
          state={irrigation}
          outputOn={Array.isArray(outputs) && outputs.find((o) => o.id === irrigation.channel)?.state === true}
          onState={(next) => {
            wateringRef.current = next.active;
            setIrrigation(next);
            // El pulso prende y apaga la salida del canal: que se vea enseguida
            setOutputs((list) => (Array.isArray(list)
              ? list.map((o) => (o.id === next.channel ? { ...o, state: next.active || (o.state && !irrigationActive) } : o))
              : list));
          }}
        />
      )}

      {Array.isArray(outputs) && outputs.length > 0 && (
        <Card
          title="Salidas"
          icon="power-off"
          className=""
          rightContent={<Aside>{onCount} de {outputs.length} encendidas</Aside>}
        >
          <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
            {outputs.map((o) => (
              <OutputSwitch
                key={o.id}
                output={o}
                pending={pending.has(o.id)}
                failure={outputErrors.get(o.id)}
                onToggle={() => toggle(o)}
              />
            ))}
          </div>
        </Card>
      )}

      {thm && thm !== ABSENT && (
        <Card title="Clima" icon="cloud-sun" className="" rightContent={<Aside>Sensor DHT22</Aside>}>
          {thm.sensorOk ? (
            <div className="p-4">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <Reading label="Temperatura" value={fmt(1).format(thm.temperature)} unit="°C" />
                <Reading label="Humedad" value={fmt(0).format(thm.humidity)} unit="%" />
                <Reading label="VPD" value={fmt(2).format(thm.vpd)} unit="kPa" className="col-span-2 sm:col-span-1" />
              </div>
              {stage && (
                <p className="mt-4 text-sm">
                  <span
                    aria-hidden
                    className={`mr-2 inline-block h-2.5 w-2.5 rounded-full ${stage.danger ? 'bg-red-500' : 'bg-green-500'}`}
                  />
                  <span className="text-gray-500 dark:text-gray-400">El VPD actual corresponde a </span>
                  <span className={`font-semibold ${stage.danger ? 'text-red-600 dark:text-red-400' : ''}`}>{stage.label}</span>
                </p>
              )}
            </div>
          ) : (
            <SensorError />
          )}
        </Card>
      )}

      {probe && probe !== ABSENT && (
        <Card title="Sonda de temperatura" icon="temperature-half" className="" rightContent={<Aside>Sensor DS18B20</Aside>}>
          {probe.sensorOk ? (
            <div className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-3">
              <Reading label="Temperatura" value={fmt(1).format(probe.temperature)} unit="°C" />
            </div>
          ) : (
            <SensorError />
          )}
        </Card>
      )}

      {Array.isArray(outputs) && (
        <Card
          title="Horarios"
          icon="clock"
          className=""
          rightContent={
            <a href="/timer" className="text-sm font-semibold text-blue-600 dark:text-blue-400">
              {sortedAlarms.length ? 'Editar' : 'Agregar'}
            </a>
          }
        >
          {sortedAlarms.length === 0 ? (
            <p className="p-4 text-sm text-gray-500 dark:text-gray-400">No hay horarios programados.</p>
          ) : (
            <ul className="divide-y divide-gray-200 px-4 dark:divide-gray-700">
              {sortedAlarms.map((a) => (
                <li key={a.name} className={`flex items-center gap-4 py-3 ${a.enabled ? '' : 'opacity-50'}`}>
                  <span className="w-[5ch] shrink-0 font-mono text-xl font-bold tabular-nums">
                    {pad(a.hour)}:{pad(a.minute)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">
                      {a.extraParams?.[1] === 1 ? 'Enciende' : 'Apaga'} la salida {a.extraParams?.[0]}
                    </span>
                    <span className="block truncate text-sm text-gray-500 dark:text-gray-400">
                      {describeDays(a.daysOfWeek ?? [])} · {a.name}
                    </span>
                  </span>
                  {!a.enabled && <span className="shrink-0 text-sm text-gray-500 dark:text-gray-400">Pausado</span>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {wifi && (
        <Card title="Estado de la placa" icon="wifi" className="">
          <dl className="grid gap-4 p-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-gray-500 dark:text-gray-400">Wi‑Fi</dt>
              <dd className="mt-0.5 flex items-center gap-2 font-semibold">
                <span
                  aria-hidden
                  className={`h-2.5 w-2.5 rounded-full ${wifiConnected ? 'bg-green-500' : 'bg-gray-400'}`}
                />
                {wifiConnected
                  ? wifi.ssid
                  : wifi.status === ConnectionState.CONNECTING
                    ? 'Conectando…'
                    : 'Sin conectar'}
              </dd>
            </div>
            {wifi['ap-info']?.ssid && (
              <div>
                <dt className="text-gray-500 dark:text-gray-400">Red propia de la placa</dt>
                <dd className="mt-0.5 font-mono">{wifi['ap-info'].ssid}</dd>
              </div>
            )}
          </dl>
          {wifiConnected && (
            <p className="px-4 pb-4 text-sm text-gray-500 dark:text-gray-400">
              Mientras esta página está abierta, la placa pausa la conexión con la nube y el portal la muestra sin
              conexión. Vuelve sola menos de un minuto después de cerrarla.
            </p>
          )}
        </Card>
      )}
    </div>
  );
}
