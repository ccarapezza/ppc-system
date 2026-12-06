// Cliente mínimo de la API REST de OpenRemote y traducción de assets al
// modelo que usan los componentes del portal (Device / DeviceInfo).
//
// Cada placa es un ThingAsset con atributos alimentados por el MQTT Agent
// (ver infra/openremote/poc/provision_device.py): deviceId, deviceType,
// online, temperature, humidity, vpd, stage, sensorOk, output0..N, etc.
import { config } from './config';
import type { Device, DeviceInfo, DeviceType, DigitalOutput, Irrigation, IrrigationResult, VpdStage } from '@/types/mqtt';
import type { RawPoint } from './history-core';

interface OrAttribute {
  name: string;
  type: string;
  value?: unknown;
  timestamp?: number;
}

export interface OrAsset {
  id: string;
  name: string;
  type: string;
  createdOn?: number;
  attributes: Record<string, OrAttribute>;
}

export class OpenRemoteError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

async function api<T>(token: string, method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${config.orApiUrl}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  if (!res.ok) throw new OpenRemoteError(res.status, `OpenRemote ${method} ${path}: HTTP ${res.status}`);
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

const value = <T>(asset: OrAsset, name: string) => asset.attributes[name]?.value as T | undefined;

// Una placa PPC es un ThingAsset con atributo deviceId
export const isPpcDevice = (asset: OrAsset) => asset.attributes.deviceId !== undefined;

export const deviceIdOf = (asset: OrAsset) => value<string>(asset, 'deviceId') ?? asset.id;

// Placas visibles para el usuario. A un usuario restringido (cliente)
// OpenRemote le devuelve sólo los assets vinculados a él.
export async function fetchDeviceAssets(token: string): Promise<OrAsset[]> {
  const assets = await api<OrAsset[]>(token, 'POST', '/asset/query', {
    realm: { name: config.orRealm },
    types: ['ThingAsset'],
  });
  return assets.filter(isPpcDevice);
}

// Escribe un atributo (p. ej. output0 = true). El MQTT Agent lo publica en
// devices/<MAC>/control y la placa confirma publicando su estado.
export async function writeAttribute(token: string, assetId: string, name: string, newValue: unknown) {
  const result = await api<{ failure?: string }>(
    token, 'PUT', `/asset/${encodeURIComponent(assetId)}/attribute/${encodeURIComponent(name)}`, newValue,
  );
  if (result?.failure) throw new OpenRemoteError(400, `No se pudo escribir ${name}: ${result.failure}`);
}

// Historial de un atributo. query es la consulta de OpenRemote: todos los
// puntos ({type: 'all'}) o resumidos por tramos ({type: 'interval', ...}).
export async function queryDatapoints(
  token: string, assetId: string, attribute: string, query: Record<string, unknown>,
): Promise<RawPoint[]> {
  const points = await api<RawPoint[] | undefined>(
    token, 'POST', `/asset/datapoint/${encodeURIComponent(assetId)}/${encodeURIComponent(attribute)}`, query,
  );
  return Array.isArray(points) ? points : [];
}

const lastUpdate = (asset: OrAsset) =>
  Math.max(0, ...Object.values(asset.attributes).map((a) => a.timestamp ?? 0));

export function toDevice(asset: OrAsset, userId?: string): Device {
  const updated = lastUpdate(asset);
  return {
    asset_id: asset.id,
    device_id: deviceIdOf(asset),
    device_name: asset.name,
    device_type: (value<string>(asset, 'deviceType') ?? 'base') as DeviceType,
    is_online: value<boolean>(asset, 'online') === true,
    last_seen: new Date(updated || Date.now()).toISOString(),
    first_seen: new Date(asset.createdOn ?? Date.now()).toISOString(),
    linked: true,
    user_id: userId,
  };
}

// Riego del canal 1: la placa lo tiene si existe el atributo irrigation0Seconds
// (lo crea provision_device.py --irrigation)
function toIrrigation(asset: OrAsset): Irrigation | undefined {
  if (asset.attributes.irrigation0Seconds === undefined) return undefined;
  const result = value<IrrigationResult>(asset, 'irrigation0LastResult') ?? 'none';
  // Con un firmware anterior a la 1.5 estos dos no llegan (queda el texto "null")
  const source = value<string>(asset, 'irrigation0LastSource');
  const mode = value<string>(asset, 'irrigation0LastMode');
  return {
    channel: 0,
    total: value<number>(asset, 'irrigation0Seconds') ?? 0,
    remaining: value<number>(asset, 'irrigation0Remaining') ?? 0,
    remainingAt: asset.attributes.irrigation0Remaining?.timestamp,
    lph: value<number>(asset, 'irrigation0Lph') || 4,
    drippers: value<number>(asset, 'irrigation0Drippers') || 1,
    last: result === 'none' ? undefined : {
      planned: value<number>(asset, 'irrigation0LastPlanned') ?? 0,
      elapsed: value<number>(asset, 'irrigation0LastElapsed') ?? 0,
      result,
      at: value<number>(asset, 'irrigation0LastAt') || undefined,
      source: source === 'manual' || source === 'schedule' ? source : undefined,
      mode: mode === 'pulse' || mode === 'direct' ? mode : undefined,
    },
  };
}

export function toDeviceInfo(asset: OrAsset): DeviceInfo {
  const outputs: DigitalOutput[] = Object.keys(asset.attributes)
    .map((name) => /^output(\d+)$/.exec(name))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ id: Number(m[1]), state: value<boolean>(asset, m[0]) === true }))
    .sort((a, b) => a.id - b.id);

  return {
    digitalOutputs: outputs.length > 0 ? outputs : undefined,
    irrigation: toIrrigation(asset),
    temperature: value<number>(asset, 'temperature'),
    humidity: value<number>(asset, 'humidity'),
    vpd: value<number>(asset, 'vpd'),
    stage: value<VpdStage>(asset, 'stage'),
    sensorOk: value<boolean>(asset, 'sensorOk'),
    // Sonda DS18B20 de una placa que además tiene DHT22 (la placa la publica
    // con otros nombres para no pisar la temperatura del DHT)
    temp_temperature: value<number>(asset, 'probeTemperature'),
    temp_sensorOk: value<boolean>(asset, 'probeOk'),
    firmware: value<string>(asset, 'firmwareVersion') || undefined,
    history: {
      temperature: asset.attributes.temperature !== undefined,
      probe: asset.attributes.probeTemperature !== undefined,
      humidity: asset.attributes.humidity !== undefined,
      vpd: asset.attributes.vpd !== undefined,
      irrigation: asset.attributes.irrigation0Event !== undefined,
    },
    _lastUpdate: lastUpdate(asset) || undefined,
  };
}
