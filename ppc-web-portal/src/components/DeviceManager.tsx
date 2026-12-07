'use client';

import { useDevices } from '@/contexts/DeviceContext';
import type { LinkResult } from '@/contexts/DeviceContext';
import { useGroups } from '@/contexts/GroupContext';
import type { Group } from '@/contexts/GroupContext';
import { useSession } from '@/contexts/SessionContext';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Device, DeviceInfo, DeviceType } from '@/types/mqtt';
import { DeviceDetail } from './DeviceDetail';
import { GroupPanel } from './groups/GroupPanel';
import { ROLE_LABEL, plural } from './groups/labels';
import { LinkDialog } from './LinkDialog';
import { ConfirmDialog } from './ui/ConfirmDialog';

const deviceTypeLabel: Record<DeviceType, string> = {
  base: 'Base',
  timer: 'Timer',
  thm: 'THM',
  temp: 'Temp',
  full: 'Full',
  board: 'Board',
};

const relativeTime = new Intl.RelativeTimeFormat('es', { numeric: 'auto' });

// "hace 3 minutos", "ayer"… para la última señal de la placa
function sinceLabel(dateString: string): string {
  const time = new Date(dateString).getTime();
  if (!Number.isFinite(time)) return '—';
  const seconds = Math.round((time - Date.now()) / 1000);
  const abs = Math.abs(seconds);
  if (abs < 45) return 'hace instantes';
  if (abs < 3600) return relativeTime.format(Math.round(seconds / 60), 'minute');
  if (abs < 86400) return relativeTime.format(Math.round(seconds / 3600), 'hour');
  return relativeTime.format(Math.round(seconds / 86400), 'day');
}

function OnlineDot({ online }: { online: boolean }) {
  return (
    <span className="relative flex size-2.5" aria-hidden>
      {online && <span className="absolute inset-0 animate-ping rounded-full bg-online opacity-40 motion-reduce:hidden" />}
      <span className={`relative size-2.5 rounded-full ${online ? 'bg-online' : 'bg-ink/25'}`} />
    </span>
  );
}

const fmt = (digits: number) =>
  new Intl.NumberFormat('es-AR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const fmt0 = fmt(0);
const fmt1 = fmt(1);
const fmt2 = fmt(2);

type Reading = { label: string; value?: number; unit: string; format: Intl.NumberFormat };

// Lecturas que tiene sentido mostrar según el tipo de placa
function readingsFor(type: DeviceType, info?: DeviceInfo): Reading[] {
  if (!info) return [];
  if (type === 'thm' || type === 'board' || type === 'full') {
    return [
      { label: 'Temperatura', value: info.temperature, unit: '°C', format: fmt1 },
      { label: 'Humedad', value: info.humidity, unit: '%', format: fmt0 },
      { label: 'VPD', value: info.vpd, unit: 'kPa', format: fmt2 },
    ];
  }
  if (type === 'temp') {
    return [{ label: 'Temperatura', value: info.temp_temperature ?? info.temperature, unit: '°C', format: fmt1 }];
  }
  return [];
}

function Readings({ device, info }: { device: Device; info?: DeviceInfo }) {
  const readings = readingsFor(device.device_type, info);
  const outputs = info?.digitalOutputs ?? [];
  const sensorFailed = info?.sensorOk === false || info?.temp_sensorOk === false;
  if (readings.length === 0 && outputs.length === 0) return null;
  const dim = device.is_online ? '' : 'opacity-50';

  return (
    <div className="mt-5 space-y-4 border-t border-line pt-4">
      {readings.length > 0 &&
        (sensorFailed ? (
          <p className="text-[14px] text-danger">El sensor no está dando lecturas.</p>
        ) : (
          <dl className={`grid grid-cols-3 gap-3 ${dim}`}>
            {readings.map((r) => (
              <div key={r.label} className="min-w-0">
                <dt className="text-[13px] text-ink-soft">{r.label}</dt>
                <dd className="mt-0.5 whitespace-nowrap text-[24px] font-semibold leading-none tabular-nums" style={{ fontVariationSettings: '"wdth" 108' }}>
                  {r.value === undefined ? '—' : r.format.format(r.value)}
                  <span className="ml-1 text-[13px] font-medium text-ink-soft">{r.unit}</span>
                </dd>
              </div>
            ))}
          </dl>
        ))}
      {device.is_online && info?.irrigation && info.irrigation.total > 0 && (
        <p className="flex items-center gap-2 text-[14px] font-medium">
          <span className="size-2.5 rounded-full bg-online" aria-hidden />
          Regando el canal {info.irrigation.channel + 1}
        </p>
      )}
      {outputs.length > 0 && (
        <div className={`flex items-center gap-3 ${dim}`}>
          <span className="text-[13px] text-ink-soft">Salidas</span>
          <span className="flex gap-1" aria-hidden>
            {outputs.map((o) => (
              <span
                key={o.id}
                className={`size-3 rounded-[3px] ${o.state ? 'bg-online' : 'border-[1.5px] border-ink/25'}`}
              />
            ))}
          </span>
          <span className="text-[13px] text-ink-soft">
            {outputs.filter((o) => o.state).length} de {outputs.length} encendidas
          </span>
        </div>
      )}
    </div>
  );
}

interface DeviceCardProps {
  device: Device;
  info?: DeviceInfo;
  isOwnDevice: boolean;
  // El grupo de la placa, si se sabe. Desvincular es cosa de sus dueños.
  group?: Group;
  onUnlink: (deviceId: string) => Promise<LinkResult>;
  onUnlinkFailed: (message: string) => void;
  onOpen: (device: Device) => void;
}

const DeviceCard: React.FC<DeviceCardProps> = ({ device, info, isOwnDevice, group, onUnlink, onUnlinkFailed, onOpen }) => {
  const [isUnlinking, setIsUnlinking] = useState(false);
  const [confirmingUnlink, setConfirmingUnlink] = useState(false);
  const canUnlink = device.linked && isOwnDevice && (!group || group.role === 'owner');
  const shared = group !== undefined && group.members > 1;

  const handleUnlink = async () => {
    setConfirmingUnlink(false);
    setIsUnlinking(true);
    try {
      const result = await onUnlink(device.device_id);
      if (!result.ok) onUnlinkFailed(result.error);
    } finally {
      setIsUnlinking(false);
    }
  };

  return (
    <article className="flex flex-col rounded-2xl border border-line bg-white p-5 transition-[border-color] duration-150 hover:border-ink/25">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate text-[18px] font-semibold" title={device.device_name}>
            {device.device_name}
          </h3>
          <p className="mt-0.5 truncate font-mono text-[13px] text-ink-soft">{device.device_id}</p>
        </div>
        <span className="shrink-0 rounded-md border border-line px-2 py-0.5 font-mono text-[12px] text-ink-soft">
          {deviceTypeLabel[device.device_type as DeviceType] ?? deviceTypeLabel.base}
        </span>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-[14px]">
        <OnlineDot online={device.is_online} />
        <span className="font-medium">{device.is_online ? 'En línea' : 'Sin conexión'}</span>
        <span className="text-ink-soft">
          {device.is_online ? 'Última señal' : 'Se vio por última vez'} {sinceLabel(device.last_seen)}
        </span>
      </div>

      {device.user_id && !isOwnDevice && (
        <p className="mt-2 text-[14px] text-ink-soft">Vinculada a otra cuenta</p>
      )}

      {isOwnDevice && <Readings device={device} info={info} />}

      <div className="mt-auto flex gap-2 pt-5">
        {isOwnDevice && (
          <button onClick={() => onOpen(device)} className="btn btn-primary btn-sm flex-1">
            Abrir
          </button>
        )}
        {canUnlink && (
          <button onClick={() => setConfirmingUnlink(true)} disabled={isUnlinking} className="btn btn-danger btn-sm">
            {isUnlinking ? 'Desvinculando…' : 'Desvincular'}
          </button>
        )}
      </div>

      <ConfirmDialog
        open={confirmingUnlink}
        title="¿Desvincular esta placa?"
        confirmLabel="Desvincular"
        tone="danger"
        onConfirm={handleUnlink}
        onCancel={() => setConfirmingUnlink(false)}
      >
        {shared ? (
          <p>
            <b className="font-semibold">{device.device_name}</b> sale de «{group.name}»: deja de verla todo el grupo.
            La placa sigue funcionando; para volver a verla hace falta su código de vinculación.
          </p>
        ) : (
          <p>
            <b className="font-semibold">{device.device_name}</b> deja de estar en tu cuenta. La placa sigue
            funcionando; para volver a verla acá vas a necesitar su código de vinculación.
          </p>
        )}
      </ConfirmDialog>
    </article>
  );
};

function CardSkeleton() {
  return (
    <div className="rounded-2xl border border-line bg-white p-5" aria-hidden>
      <div className="h-5 w-2/5 animate-pulse rounded bg-mist" />
      <div className="mt-2 h-4 w-1/3 animate-pulse rounded bg-mist" />
      <div className="mt-5 h-4 w-3/5 animate-pulse rounded bg-mist" />
      <div className="mt-6 h-9 w-full animate-pulse rounded-lg bg-mist" />
    </div>
  );
}

const EMPTY_STEPS = [
  <>Enchufá la placa y, desde su red <span className="whitespace-nowrap font-semibold">PPC-AP_</span>, conectala a tu Wi‑Fi.</>,
  <>En la página de la placa abrí <b className="font-semibold">Vincular</b> y anotá el código.</>,
  <>Tocá <b className="font-semibold">Vincular placa</b> y escribilo acá.</>,
];

function EmptyState({ onLink }: { onLink: () => void }) {
  return (
    <div className="grid items-center gap-8 overflow-hidden rounded-2xl border border-line bg-white p-6 md:grid-cols-2 md:p-10">
      {/* eslint-disable-next-line @next/next/no-img-element -- WebP ya optimizado a mano */}
      <img src="/placa-ppc-recorte.webp" alt="" width={640} height={450} className="mx-auto w-full max-w-[420px]" />
      <div>
        <h2 className="display text-[clamp(1.6rem,2.6vw,2.1rem)]">Todavía no vinculaste ninguna placa</h2>
        <ol className="mt-5 space-y-3">
          {EMPTY_STEPS.map((step, i) => (
            <li key={i} className="flex gap-3 text-[15px] leading-relaxed">
              <span
                className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border-2 border-pad font-mono text-[12px] font-bold"
                aria-hidden
              >
                {i + 1}
              </span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
        <div className="mt-7 flex flex-wrap items-center gap-4">
          <button onClick={onLink} className="btn btn-primary">
            Vincular placa
          </button>
          <Link href="/#vincular" className="text-sm font-semibold text-cobalt underline-offset-4 hover:underline">
            Ver los pasos con detalle
          </Link>
        </div>
      </div>
    </div>
  );
}

export const DeviceManager: React.FC = () => {
  const { status, user } = useSession();
  const userId = user?.sub;
  const { devices, deviceInfos, isConnected, error, unlinkDevice } = useDevices();
  const { groups, loaded: groupsLoaded } = useGroups();
  // La placa abierta va en la dirección (?placa=<id>): se puede volver a ella
  // después de ingresar de nuevo, y el botón «atrás» del celular la cierra.
  // Se guarda el id y no el objeto, para mostrar siempre los datos más nuevos.
  const searchParams = useSearchParams();
  const selectedDeviceId = searchParams.get('placa');
  const selectedDevice = devices.find((d) => d.device_id === selectedDeviceId) ?? null;
  // Lo mismo con el grupo abierto (?grupo=<id>)
  const selectedGroupId = searchParams.get('grupo');
  const selectedGroup = groups.find((g) => g.id === selectedGroupId) ?? null;
  const [inviting, setInviting] = useState(false);
  const [showLinkDialog, setShowLinkDialog] = useState(false);
  const [notice, setNotice] = useState<{ text: string; failed?: boolean } | null>(null);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), notice.failed ? 9000 : 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  // El detalle se abrió desde esta lista (y no entrando directo con el enlace)
  const openedHere = useRef(false);
  useEffect(() => {
    if (!selectedDeviceId) openedHere.current = false;
  }, [selectedDeviceId]);
  const openDetail = useCallback((device: Device) => {
    openedHere.current = true;
    window.history.pushState(null, '', `/devices?placa=${encodeURIComponent(device.device_id)}`);
  }, []);
  const closeDetail = useCallback(() => {
    if (openedHere.current) window.history.back();
    else window.history.replaceState(null, '', '/devices');
  }, []);

  const groupOpenedHere = useRef(false);
  useEffect(() => {
    if (!selectedGroupId) groupOpenedHere.current = false;
  }, [selectedGroupId]);
  const openGroup = useCallback((groupId: string, invite = false) => {
    setInviting(invite);
    const url = `/devices?grupo=${encodeURIComponent(groupId)}`;
    // De un grupo a otro (uno recién creado) se reemplaza: «atrás» cierra el panel
    if (new URLSearchParams(window.location.search).has('grupo')) window.history.replaceState(null, '', url);
    else {
      groupOpenedHere.current = true;
      window.history.pushState(null, '', url);
    }
  }, []);
  const closeGroup = useCallback(() => {
    if (groupOpenedHere.current) window.history.back();
    else window.history.replaceState(null, '', '/devices');
  }, []);
  // La dirección nombra un grupo que no es de esta cuenta (o ya no lo es)
  useEffect(() => {
    if (selectedGroupId && groupsLoaded && !selectedGroup) window.history.replaceState(null, '', '/devices');
  }, [selectedGroupId, groupsLoaded, selectedGroup]);
  const showNotice = useCallback((text: string, failed?: boolean) => setNotice({ text, failed }), []);

  const closeLinkDialog = useCallback(() => setShowLinkDialog(false), []);
  const handleLinked = useCallback((name?: string) => {
    setShowLinkDialog(false);
    setNotice({ text: `Placa "${name ?? 'nueva'}" vinculada a tu cuenta.` });
  }, []);
  const handleUnlinkFailed = useCallback((message: string) => setNotice({ text: message, failed: true }), []);

  // Sin sesión no se muestra nada propio: SessionGate lleva al ingreso. Con la
  // sesión vencida la pantalla queda debajo del aviso, para volver a ella.
  if (status === 'loading' || status === 'anonymous') {
    return (
      <div className="mx-auto max-w-[1240px] px-4 py-10 sm:px-6 lg:px-8" aria-busy="true">
        <p className="sr-only">Cargando sesión…</p>
        <div className="h-10 w-56 animate-pulse rounded-lg bg-mist" />
        <div className="mt-8 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
        </div>
      </div>
    );
  }

  const offline = status === 'recovering' || !!error;
  const loaded = isConnected || !!error;
  const online = devices.filter((d) => d.is_online).length;

  // Las placas, por grupo. Mientras hay un solo grupo y una sola persona, la
  // lista se ve sin encabezados, como siempre.
  const groupOf = new Map<string, Group>();
  for (const group of groups) for (const assetId of group.boards) groupOf.set(assetId, group);
  const inGroup = (group: Group) => devices.filter((d) => d.asset_id !== undefined && groupOf.get(d.asset_id) === group);
  const loose = devices.filter((d) => d.asset_id === undefined || !groupOf.has(d.asset_id));
  const only = groups.length === 1 ? groups[0] : null;
  const grouped = groups.length > 1 || (only !== null && (only.members > 1 || only.role !== 'owner'));
  const card = (device: Device) => (
    <DeviceCard
      key={device.device_id}
      device={device}
      info={deviceInfos.get(device.device_id)}
      isOwnDevice={device.user_id === userId}
      group={device.asset_id ? groupOf.get(device.asset_id) : undefined}
      onUnlink={unlinkDevice}
      onUnlinkFailed={handleUnlinkFailed}
      onOpen={openDetail}
    />
  );

  return (
    <div className="mx-auto max-w-[1240px] px-4 py-10 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div>
          <h1 className="display text-[clamp(2rem,3.4vw,2.6rem)]">Mis placas</h1>
          <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[15px] text-ink-soft">
            <span className="inline-flex items-center gap-2">
              <OnlineDot online={isConnected} />
              <span className="font-medium text-ink">
                {isConnected ? 'Conectado a la nube' : offline ? 'Sin conexión con la nube' : 'Conectando…'}
              </span>
            </span>
            {isConnected && devices.length > 0 && (
              <span>
                {online} de {devices.length} en línea
              </span>
            )}
          </p>
        </div>
        {(devices.length > 0 || grouped) && (
          <div className="flex flex-wrap items-center gap-2">
            {!grouped && only && only.role === 'owner' && only.boards.length > 0 && (
              <button onClick={() => openGroup(only.id, true)} className="btn btn-secondary">
                Invitar
              </button>
            )}
            <button onClick={() => setShowLinkDialog(true)} className="btn btn-primary">
              <span aria-hidden className="text-lg leading-none">+</span> Vincular placa
            </button>
          </div>
        )}
      </div>

      {error && (
        <div role="alert" className="mt-6 rounded-xl border border-danger/30 bg-danger/5 px-4 py-3 text-[15px] text-danger">
          {error}
        </div>
      )}

      <div className="mt-8">
        {!loaded ? (
          <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            <CardSkeleton />
            <CardSkeleton />
            <CardSkeleton />
          </div>
        ) : grouped ? (
          <div className="space-y-10">
            {groups.map((group) => {
              const mine = inGroup(group);
              return (
                <section key={group.id} aria-labelledby={`grupo-${group.id}`}>
                  <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 border-b border-line pb-3">
                    <div className="min-w-0">
                      <h2 id={`grupo-${group.id}`} className="display truncate text-[22px]">{group.name}</h2>
                      <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[14px] text-ink-soft">
                        <span>{plural(group.members, 'persona', 'personas')}</span>
                        <span aria-hidden>·</span>
                        <span>{plural(group.boards.length, 'placa', 'placas')}</span>
                        {group.role === 'member' && (
                          <span className="rounded border border-line px-1.5 py-px text-[12px] font-medium">
                            {ROLE_LABEL.member}
                          </span>
                        )}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {group.role === 'owner' && group.boards.length > 0 && (
                        <button
                          onClick={() => openGroup(group.id, true)}
                          aria-label={`Invitar a ${group.name}`}
                          className="btn btn-secondary btn-sm"
                        >
                          Invitar
                        </button>
                      )}
                      <button
                        onClick={() => openGroup(group.id)}
                        aria-label={`Ver el grupo ${group.name}`}
                        className="btn btn-secondary btn-sm"
                      >
                        Ver grupo
                      </button>
                    </div>
                  </div>
                  {mine.length > 0 ? (
                    <div className="mt-5 grid gap-5 md:grid-cols-2 lg:grid-cols-3">{mine.map(card)}</div>
                  ) : (
                    <p className="mt-4 text-[15px] leading-relaxed text-ink-soft">
                      {group.boards.length > 0
                        ? 'Las placas de este grupo todavía no se pudieron leer de la nube.'
                        : group.role === 'owner'
                          ? 'Este grupo todavía no tiene placas. Vinculá una con su código o mové una desde otro grupo.'
                          : 'Este grupo todavía no tiene placas.'}
                    </p>
                  )}
                </section>
              );
            })}
            {loose.length > 0 && <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">{loose.map(card)}</div>}
          </div>
        ) : devices.length === 0 ? (
          <EmptyState onLink={() => setShowLinkDialog(true)} />
        ) : (
          <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">{devices.map(card)}</div>
        )}
      </div>

      {showLinkDialog && <LinkDialog onClose={closeLinkDialog} onLinked={handleLinked} />}

      {selectedDevice && <DeviceDetail device={selectedDevice} onClose={closeDetail} />}

      {selectedGroup && !selectedDevice && (
        <GroupPanel
          group={selectedGroup}
          focusInvite={inviting}
          onClose={closeGroup}
          onOpenGroup={openGroup}
          onNotice={showNotice}
        />
      )}

      {notice && (
        <div
          role={notice.failed ? 'alert' : 'status'}
          className="toast fixed inset-x-0 bottom-6 z-[60] mx-auto flex w-fit max-w-[calc(100%-2rem)] items-center gap-3 rounded-xl bg-ink px-4 py-3 text-[15px] text-white shadow-lg"
        >
          <span
            className={`flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] ${notice.failed ? 'bg-danger' : 'bg-online'}`}
            aria-hidden
          >
            {notice.failed ? '!' : '✓'}
          </span>
          {notice.text}
        </div>
      )}
    </div>
  );
};
