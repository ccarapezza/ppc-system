'use client';

import { pendingKey, useDevices } from '@/contexts/DeviceContext';
import { useSession } from '@/contexts/SessionContext';
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import type { Device } from '@/types/mqtt';
import { parseRange, type RangeKey } from '@/lib/history-core';
import { HistoryView } from './history/HistoryView';
import { IrrigationPanel } from './modules/IrrigationPanel';
import { TimerPanel } from './modules/TimerPanel';
import { ThmPanel } from './modules/ThmPanel';
import { TempPanel } from './modules/TempPanel';

interface DeviceDetailProps {
  device: Device;
  onClose: () => void;
}

export const DeviceDetail: React.FC<DeviceDetailProps> = ({ device, onClose }) => {
  const { user } = useSession();
  const { deviceInfos, pendingOutputs, outputErrors, error, requestDeviceInfo, controlDigitalOutput, writeDeviceAttribute } = useDevices();

  const deviceInfo = deviceInfos.get(device.device_id);
  // Sólo se muestra "cargando" la primera vez; después el contexto
  // actualiza los datos en el lugar
  const isLoading = !deviceInfo;
  const isOwnDevice = device.user_id === user?.sub;

  // Pedir datos frescos al abrir (el contexto ya hace el polling)
  useEffect(() => {
    if (isOwnDevice) requestDeviceInfo(device.device_id);
  }, [device.device_id, isOwnDevice, requestDeviceInfo]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const pendingOutputIds = new Set(
    (deviceInfo?.digitalOutputs ?? [])
      .filter((o) => pendingOutputs.has(pendingKey(device.device_id, o.id)))
      .map((o) => o.id),
  );

  const outputErrorById = new Map(
    (deviceInfo?.digitalOutputs ?? [])
      .map((o) => [o.id, outputErrors.get(pendingKey(device.device_id, o.id))] as const)
      .filter((e): e is readonly [number, string] => e[1] !== undefined),
  );

  const handleOutputToggle = (outputId: number, currentState: boolean) => {
    controlDigitalOutput(device.device_id, outputId, !currentState);
  };

  // La vista y el período van en la dirección (?vista=historial&rango=7d), al
  // lado de la placa: se conservan al recargar y al volver a ingresar. Se
  // reemplaza la entrada del historial del navegador en vez de sumar otra, así
  // «atrás» sigue cerrando la placa.
  const params = useSearchParams();
  const sources = deviceInfo?.history;
  const assetId = device.asset_id;
  const hasHistory = !!assetId && (!!deviceInfo?.irrigation ||
    !!(sources && (sources.temperature || sources.probe || sources.humidity || sources.vpd)));
  const view: 'status' | 'history' = params.get('vista') === 'historial' && hasHistory ? 'history' : 'status';
  const rangeKey = parseRange(params.get('rango'));
  const setQuery = useCallback((changes: Record<string, string | null>) => {
    const next = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) next.delete(key);
      else next.set(key, value);
    }
    window.history.replaceState(null, '', `${window.location.pathname}?${next.toString()}`);
  }, []);
  const showView = (next: 'status' | 'history') =>
    setQuery(next === 'history' ? { vista: 'historial' } : { vista: null, rango: null });
  const showRange = useCallback((key: RangeKey) => setQuery({ rango: key === '24h' ? null : key }), [setQuery]);
  const [reloadTick, setReloadTick] = useState(0);
  const refreshAll = () => {
    requestDeviceInfo(device.device_id);
    setReloadTick((n) => n + 1);
  };

  const deviceId = device.device_id;
  const writeAttribute = useCallback(
    (name: string, value: unknown) => writeDeviceAttribute(deviceId, name, value), [deviceId, writeDeviceAttribute]);
  const refreshInfo = useCallback(() => requestDeviceInfo(deviceId), [deviceId, requestDeviceInfo]);

  const formatTime = (timeString: string) => {
    try {
      return new Date(timeString).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' });
    } catch {
      return timeString;
    }
  };

  if (!isOwnDevice) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
        <div className="dialog-backdrop absolute inset-0 bg-ink/55" onClick={onClose} aria-hidden />
        <div role="dialog" aria-modal="true" aria-labelledby="detail-denied" className="dialog-panel relative w-full max-w-md rounded-2xl bg-white p-6">
          <h2 id="detail-denied" className="display text-[24px]">Esta placa no es tuya</h2>
          <p className="mt-2 text-ink-soft">
            Está vinculada a otra cuenta, así que no podés ver sus datos.
          </p>
          <div className="mt-6 flex justify-end">
            <button onClick={onClose} className="btn btn-secondary">
              Cerrar
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
      <div className="dialog-backdrop absolute inset-0 bg-ink/55" onClick={onClose} aria-hidden />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="detail-title"
        className="dialog-panel relative max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-2xl bg-white"
      >
        {/* Header */}
        <div className="sticky top-0 z-10 border-b border-line bg-white/95 backdrop-blur">
          <div className={`flex items-center justify-between gap-4 px-4 pt-4 sm:px-6 ${hasHistory ? 'pb-2' : 'pb-4'}`}>
            <div className="min-w-0">
              <h2 id="detail-title" className="display truncate text-[26px]">{device.device_name}</h2>
              <p className="mt-0.5 font-mono text-[13px] text-ink-soft">{device.device_id}</p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                onClick={refreshAll}
                className="btn btn-secondary btn-sm"
                disabled={isLoading}
              >
                {isLoading ? 'Actualizando…' : 'Actualizar'}
              </button>
              <button
                onClick={onClose}
                aria-label="Cerrar"
                className="btn btn-sm w-9 px-0 text-xl leading-none text-ink-soft hover:text-ink"
              >
                ×
              </button>
            </div>
          </div>
          {hasHistory && (
            <div role="tablist" aria-label="Qué ver de la placa" className="-mb-px flex gap-6 px-4 sm:px-6">
              {([['status', 'Estado'], ['history', 'Historial']] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  id={`detail-tab-${key}`}
                  aria-selected={view === key}
                  aria-controls="detail-view"
                  onClick={() => showView(key)}
                  className={`min-h-[44px] border-b-2 px-0.5 text-[15px] font-semibold transition-colors duration-150 ${
                    view === key ? 'border-ink text-ink' : 'border-transparent text-ink-soft hover:text-ink'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Content */}
        <div
          id="detail-view"
          role={hasHistory ? 'tabpanel' : undefined}
          aria-labelledby={hasHistory ? `detail-tab-${view}` : undefined}
          className="px-4 py-5 sm:p-6"
        >
          {isLoading ? (
            <div className="flex items-center justify-center py-12">
              <div className="h-7 w-7 animate-spin rounded-full border-2 border-line border-t-cobalt"></div>
              <span className="ml-3 text-ink-soft">Leyendo la placa…</span>
            </div>
          ) : !deviceInfo ? (
            <div className="text-center py-12">
              <p className="text-ink-soft">
                No se pudo leer la placa.
              </p>
              <button
                onClick={() => requestDeviceInfo(device.device_id)}
                className="btn btn-primary mt-4"
              >
                Reintentar
              </button>
            </div>
          ) : view === 'history' && assetId ? (
            <HistoryView
              assetId={assetId}
              info={deviceInfo}
              rangeKey={rangeKey}
              onRange={showRange}
              reloadTick={reloadTick}
            />
          ) : (
            <div className="space-y-4">
              {error && (
                <div role="alert" className="rounded-xl border border-danger/30 bg-danger/5 px-4 py-3 text-[15px] text-danger">
                  {error}
                </div>
              )}

              {/* Device Time — shown for all device types */}
              {deviceInfo.time && (
                <section className="flex flex-wrap items-baseline justify-between gap-2 rounded-xl border border-line px-5 py-4">
                  <h3 className="text-[17px] font-semibold">Hora de la placa</h3>
                  <p className="font-mono text-[18px] tabular-nums">{formatTime(deviceInfo.time.time)}</p>
                </section>
              )}

              {/* Riego por pulsos: lo tienen las placas con el módulo (firmware 1.4+) */}
              {deviceInfo.irrigation && (
                <IrrigationPanel
                  deviceId={deviceId}
                  deviceName={device.device_name}
                  irrigation={deviceInfo.irrigation}
                  outputOn={deviceInfo.digitalOutputs?.find((o) => o.id === deviceInfo.irrigation?.channel)?.state === true}
                  online={device.is_online}
                  write={writeAttribute}
                  refresh={refreshInfo}
                />
              )}

              {/* Module panels — composable por tipo de dispositivo */}
              {(['timer', 'full', 'board'].includes(device.device_type)) && (
                <TimerPanel
                  digitalOutputs={deviceInfo.digitalOutputs}
                  alarms={deviceInfo.alarms}
                  pendingOutputIds={pendingOutputIds}
                  outputErrors={outputErrorById}
                  online={device.is_online}
                  irrigation={deviceInfo.irrigation}
                  onOutputToggle={handleOutputToggle}
                />
              )}

              {(['thm', 'full', 'board'].includes(device.device_type)) && (
                <ThmPanel
                  temperature={deviceInfo.temperature}
                  humidity={deviceInfo.humidity}
                  vpd={deviceInfo.vpd}
                  stage={deviceInfo.stage}
                  sensorOk={deviceInfo.sensorOk}
                />
              )}

              {/* Placa sólo con sonda: sus campos son los de siempre. Placa con
                  DHT22 y sonda: la sonda viene aparte, si la placa la tiene */}
              {device.device_type === 'temp' && (
                <TempPanel temperature={deviceInfo.temperature} sensorOk={deviceInfo.sensorOk} />
              )}
              {device.device_type === 'full' &&
                (deviceInfo.temp_temperature !== undefined || deviceInfo.temp_sensorOk !== undefined) && (
                <TempPanel
                  title="Sonda de temperatura"
                  temperature={deviceInfo.temp_temperature}
                  sensorOk={deviceInfo.temp_sensorOk}
                />
              )}

              {/* Device Status Summary — shown for all device types */}
              <section className="rounded-xl border border-line p-5">
                <h3 className="mb-4 text-[17px] font-semibold">Estado de la placa</h3>
                <dl className="grid gap-x-6 gap-y-4 text-[15px] sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <dt className="text-[13px] text-ink-soft">Conexión</dt>
                    <dd className="mt-0.5 flex items-center gap-2 font-semibold">
                      <span className={`size-2.5 rounded-full ${device.is_online ? 'bg-online' : 'bg-ink/25'}`} aria-hidden />
                      {device.is_online ? 'En línea' : 'Sin conexión'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[13px] text-ink-soft">Tipo</dt>
                    <dd className="mt-0.5 font-mono capitalize">{device.device_type}</dd>
                  </div>
                  <div>
                    <dt className="text-[13px] text-ink-soft">Última señal</dt>
                    <dd className="mt-0.5 tabular-nums">{formatTime(device.last_seen)}</dd>
                  </div>
                  <div>
                    <dt className="text-[13px] text-ink-soft">Registrada</dt>
                    <dd className="mt-0.5 tabular-nums">{formatTime(device.first_seen)}</dd>
                  </div>
                </dl>
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
