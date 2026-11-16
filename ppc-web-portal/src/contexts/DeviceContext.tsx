'use client';

// Estado de las placas del usuario, leído de la API de OpenRemote con el
// token de Keycloak del propio usuario. OpenRemote ya limita lo que ve cada
// cliente (usuario restringido + assets vinculados), así que acá no hay
// lógica de permisos.
//
// Por ahora se actualiza por polling; más adelante se puede pasar al
// websocket de eventos de OpenRemote.
//
// Las funciones del contexto son estables (useCallback) y el estado sólo
// cambia si cambian los datos: los componentes las usan en efectos, y una
// función nueva por render dispara un bucle de consultas.
import React, {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, ReactNode,
} from 'react';
import { useAuth } from 'react-oidc-context';
import type { Device, DeviceInfo } from '@/types/mqtt';
import {
  OpenRemoteError, OrAsset, deviceIdOf, fetchDeviceAssets, toDevice, toDeviceInfo, writeAttribute,
} from '@/lib/openremote';

const POLL_INTERVAL_MS = 5000;
// Re-lecturas después de una orden: la placa confirma en unos cientos de ms
const CONFIRM_REFRESH_MS = [600, 1500, 3000];
const CONFIRM_TIMEOUT_MS = 8000;

const outputKey = (deviceId: string, outputId: number) => `${deviceId}:${outputId}`;

export type LinkResult = { ok: true; name?: string } | { ok: false; error: string };

interface DeviceContextType {
  devices: Device[];
  deviceInfos: Map<string, DeviceInfo>;
  isConnected: boolean;
  error: string | null;
  // Salidas con una orden enviada y todavía sin confirmar: clave
  // "<deviceId>:<outputId>" -> estado pedido
  pendingOutputs: ReadonlyMap<string, boolean>;
  linkDeviceByCode: (code: string) => Promise<LinkResult>;
  unlinkDevice: (deviceId: string) => Promise<LinkResult>;
  requestDeviceInfo: (deviceId: string) => void;
  controlDigitalOutput: (deviceId: string, outputId: number, state: boolean) => void;
  reconnect: () => void;
}

const DeviceContext = createContext<DeviceContextType | null>(null);

// Firma de los datos, para no re-renderizar si nada cambió
const signature = (assets: OrAsset[]) => JSON.stringify(assets.map((a) => [
  a.id, a.name,
  Object.entries(a.attributes).map(([name, attr]) => [name, attr.value, attr.timestamp]),
]));

export const pendingKey = outputKey;

export const DeviceProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const auth = useAuth();
  const userId = auth.user?.profile.sub;
  const [devices, setDevices] = useState<Device[]>([]);
  const [deviceInfos, setDeviceInfos] = useState<Map<string, DeviceInfo>>(new Map());
  const [isConnected, setIsConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingOutputs, setPendingOutputs] = useState<ReadonlyMap<string, boolean>>(new Map());

  // El token se renueva solo; se lee siempre el último sin reiniciar el polling
  const tokenRef = useRef<string | undefined>(undefined);
  tokenRef.current = auth.user?.access_token;
  const devicesRef = useRef<Device[]>([]);
  const lastSignatureRef = useRef<string>('');
  const pendingRef = useRef(new Map<string, { target: boolean; timer: ReturnType<typeof setTimeout> }>());
  const inFlightRef = useRef(false);

  const clearPending = useCallback((key: string) => {
    const entry = pendingRef.current.get(key);
    if (!entry) return;
    clearTimeout(entry.timer);
    pendingRef.current.delete(key);
    setPendingOutputs(new Map([...pendingRef.current].map(([k, v]) => [k, v.target])));
  }, []);

  const refresh = useCallback(async () => {
    const token = tokenRef.current;
    if (!token || inFlightRef.current) return;  // nunca dos consultas a la vez
    inFlightRef.current = true;
    try {
      const assets = await fetchDeviceAssets(token);
      const sig = signature(assets);
      if (sig !== lastSignatureRef.current) {
        lastSignatureRef.current = sig;
        const newDevices = assets.map((a) => toDevice(a, userId));
        const newInfos = new Map(assets.map((a) => [deviceIdOf(a), toDeviceInfo(a)]));
        devicesRef.current = newDevices;
        setDevices(newDevices);
        setDeviceInfos(newInfos);
        // Órdenes confirmadas: la placa ya reporta el estado pedido
        for (const [key, { target }] of [...pendingRef.current]) {
          const [deviceId, outputId] = key.split(':');
          const output = newInfos.get(deviceId)?.digitalOutputs?.find((o) => o.id === Number(outputId));
          if (output?.state === target) clearPending(key);
        }
      }
      setIsConnected(true);
      setError((prev) => (prev === 'No se pudo conectar con la nube' ? null : prev));
    } catch (err) {
      console.error('[OR] Error al leer las placas:', err);
      setIsConnected(false);
      setError(err instanceof OpenRemoteError && err.status === 401
        ? 'La sesión venció, volvé a ingresar'
        : 'No se pudo conectar con la nube');
    } finally {
      inFlightRef.current = false;
    }
  }, [userId, clearPending]);

  useEffect(() => {
    if (!auth.isAuthenticated) {
      lastSignatureRef.current = '';
      devicesRef.current = [];
      setDevices([]);
      setDeviceInfos(new Map());
      setIsConnected(false);
      return;
    }
    refresh();
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, POLL_INTERVAL_MS);
    return () => clearInterval(id);
  }, [auth.isAuthenticated, refresh]);

  const controlDigitalOutput = useCallback((deviceId: string, outputId: number, state: boolean) => {
    const token = tokenRef.current;
    const device = devicesRef.current.find((d) => d.device_id === deviceId);
    const key = outputKey(deviceId, outputId);
    if (!token || !device?.asset_id || pendingRef.current.has(key)) return;

    const timer = setTimeout(() => {
      clearPending(key);
      setError(`La placa no confirmó el cambio de la salida ${outputId}`);
    }, CONFIRM_TIMEOUT_MS);
    pendingRef.current.set(key, { target: state, timer });
    setPendingOutputs(new Map([...pendingRef.current].map(([k, v]) => [k, v.target])));
    setError(null);

    writeAttribute(token, device.asset_id, `output${outputId}`, state)
      .then(() => CONFIRM_REFRESH_MS.forEach((ms) => setTimeout(refresh, ms)))
      .catch((err) => {
        console.error('[OR] Error al controlar la salida:', err);
        clearPending(key);
        setError(`No se pudo cambiar la salida ${outputId}`);
      });
  }, [refresh, clearPending]);

  const requestDeviceInfo = useCallback(() => { refresh(); }, [refresh]);

  // Vincular / desvincular pasa por el servidor del portal (/api/devices/link),
  // que valida el código y opera en OpenRemote con un usuario de servicio
  const callLinkApi = useCallback(async (method: 'POST' | 'DELETE', body: object): Promise<LinkResult> => {
    const token = tokenRef.current;
    if (!token) return { ok: false, error: 'Tu sesión venció, volvé a ingresar.' };
    try {
      const res = await fetch('/api/devices/link', {
        method,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return { ok: false, error: data.error ?? `Error ${res.status}` };
      lastSignatureRef.current = '';  // forzar a redibujar la lista
      await refresh();
      return { ok: true, name: data.name };
    } catch {
      return { ok: false, error: 'No se pudo conectar con el portal.' };
    }
  }, [refresh]);

  const linkDeviceByCode = useCallback(
    (code: string) => callLinkApi('POST', { code }), [callLinkApi]);

  const unlinkDevice = useCallback(async (deviceId: string): Promise<LinkResult> => {
    const device = devicesRef.current.find((d) => d.device_id === deviceId);
    if (!device?.asset_id) return { ok: false, error: 'No se encontró la placa.' };
    const result = await callLinkApi('DELETE', { assetId: device.asset_id });
    if (!result.ok) setError(result.error);
    return result;
  }, [callLinkApi]);

  // Limpiar timers al desmontar
  useEffect(() => () => {
    for (const { timer } of pendingRef.current.values()) clearTimeout(timer);
  }, []);

  const contextValue = useMemo<DeviceContextType>(() => ({
    devices,
    deviceInfos,
    isConnected,
    error,
    pendingOutputs,
    linkDeviceByCode,
    unlinkDevice,
    requestDeviceInfo,
    controlDigitalOutput,
    reconnect: requestDeviceInfo,
  }), [devices, deviceInfos, isConnected, error, pendingOutputs, linkDeviceByCode, unlinkDevice,
       requestDeviceInfo, controlDigitalOutput]);

  return <DeviceContext.Provider value={contextValue}>{children}</DeviceContext.Provider>;
};

export const useDevices = (): DeviceContextType => {
  const context = useContext(DeviceContext);
  if (!context) throw new Error('useDevices debe usarse dentro de DeviceProvider');
  return context;
};
