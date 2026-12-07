'use client';

// Estado de las placas del usuario, leído de la API de OpenRemote con el
// token de Keycloak del propio usuario. OpenRemote ya limita lo que ve cada
// cliente (usuario restringido + assets vinculados), así que acá no hay
// lógica de permisos.
//
// El token se pide a la sesión (contexts/SessionContext.tsx) antes de cada
// consulta: llega siempre vigente, o no llega. Acá no se decide si la sesión
// venció; eso lo muestra components/SessionGate.tsx.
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
import { useSession } from '@/contexts/SessionContext';
import type { Device, DeviceInfo } from '@/types/mqtt';
import {
  OpenRemoteError, OrAsset, deviceIdOf, fetchDeviceAssets, toDevice, toDeviceInfo, writeAttribute,
} from '@/lib/openremote';

const POLL_INTERVAL_MS = 5000;
// Si la nube no responde, las consultas se espacian hasta este tope
const POLL_MAX_INTERVAL_MS = 30000;
// Con una orden sin confirmar se lee cada segundo: la placa confirma en unos
// cientos de ms, y con el polling normal (5 s) la confirmación podía llegar
// después del plazo y mostrarse un error de una orden que sí se cumplió
const CONFIRM_POLL_MS = 1000;
const CONFIRM_TIMEOUT_MS = 10000;
// Cuánto queda a la vista el error de una salida
const OUTPUT_ERROR_MS = 15000;

const OFFLINE_HELP = 'La placa está sin conexión, la orden no se envió.';
const CLOUD_ERROR = 'No se pudo conectar con la nube';

// No hay un token para hablar con la nube (sin sesión, o sin red para renovarlo)
class NoSessionError extends Error {}

const outputKey = (deviceId: string, outputId: number) => `${deviceId}:${outputId}`;

export type LinkResult =
  | { ok: true; name?: string }
  // `groups`: quien vincula es dueña de varios grupos y tiene que elegir uno
  | { ok: false; error: string; groups?: { id: string; name: string }[] };
export type WriteResult = { ok: true } | { ok: false; error: string };

interface DeviceContextType {
  devices: Device[];
  deviceInfos: Map<string, DeviceInfo>;
  isConnected: boolean;
  error: string | null;
  // Salidas con una orden enviada y todavía sin confirmar: clave
  // "<deviceId>:<outputId>" -> estado pedido
  pendingOutputs: ReadonlyMap<string, boolean>;
  // Última orden fallida de cada salida (misma clave) -> mensaje. Se borra
  // sola, al reintentar, o si la placa termina reportando el estado pedido
  outputErrors: ReadonlyMap<string, string>;
  // `groupId`: a qué grupo va la placa, si quien vincula es dueña de varios
  linkDeviceByCode: (code: string, groupId?: string) => Promise<LinkResult>;
  unlinkDevice: (deviceId: string) => Promise<LinkResult>;
  // Token vigente del usuario, para leer de la nube lo que no está en este
  // contexto (el historial). null si no hay sesión utilizable ahora.
  getToken: () => Promise<string | null>;
  requestDeviceInfo: (deviceId: string) => void;
  controlDigitalOutput: (deviceId: string, outputId: number, state: boolean) => void;
  // Escribe un atributo de la placa (una orden). Resuelve cuando la nube la
  // aceptó: que la placa la haya cumplido se ve después, en sus datos.
  writeDeviceAttribute: (deviceId: string, name: string, value: unknown) => Promise<WriteResult>;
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
  const { status, user, getToken, renew } = useSession();
  const userId = user?.sub;
  // Con la sesión sin red ("recovering") se sigue consultando: vuelve sola
  const active = status === 'ok' || status === 'recovering';
  const statusRef = useRef(status);
  statusRef.current = status;
  const [devices, setDevices] = useState<Device[]>([]);
  const [deviceInfos, setDeviceInfos] = useState<Map<string, DeviceInfo>>(new Map());
  const [isConnected, setIsConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingOutputs, setPendingOutputs] = useState<ReadonlyMap<string, boolean>>(new Map());

  const devicesRef = useRef<Device[]>([]);
  const lastSignatureRef = useRef<string>('');
  const pendingRef = useRef(new Map<string, { target: boolean; timer: ReturnType<typeof setTimeout> }>());
  const [outputErrors, setOutputErrors] = useState<ReadonlyMap<string, string>>(new Map());
  const outputErrorsRef = useRef(
    new Map<string, { target: boolean; message: string; timer: ReturnType<typeof setTimeout> }>());
  const inFlightRef = useRef<Promise<boolean> | null>(null);

  // Llama a la nube con un token vigente. Si igual lo rechaza (401), lo
  // renueva y prueba una vez más.
  const withToken = useCallback(async <T,>(call: (token: string) => Promise<T>): Promise<T> => {
    const token = await getToken();
    if (!token) throw new NoSessionError();
    try {
      return await call(token);
    } catch (err) {
      if (!(err instanceof OpenRemoteError && err.status === 401)) throw err;
      const fresh = (await renew(true)) ? await getToken() : null;
      if (fresh) return call(fresh);
      // No se pudo renovar. Si la sesión terminó lo avisa la sesión; si fue
      // por la red, es la nube la que no responde.
      if (statusRef.current === 'ok') throw err;
      throw new NoSessionError();
    }
  }, [getToken, renew]);

  const sessionHelp = useCallback(() => (statusRef.current === 'recovering'
    ? 'No hay conexión con la nube. Probá de nuevo en un momento.'
    : 'Tu sesión venció. Ingresá de nuevo y repetí la orden.'), []);

  const clearPending = useCallback((key: string) => {
    const entry = pendingRef.current.get(key);
    if (!entry) return;
    clearTimeout(entry.timer);
    pendingRef.current.delete(key);
    setPendingOutputs(new Map([...pendingRef.current].map(([k, v]) => [k, v.target])));
  }, []);

  const clearOutputError = useCallback((key: string) => {
    const entry = outputErrorsRef.current.get(key);
    if (!entry) return;
    clearTimeout(entry.timer);
    outputErrorsRef.current.delete(key);
    setOutputErrors(new Map([...outputErrorsRef.current].map(([k, v]) => [k, v.message])));
  }, []);

  const failOutput = useCallback((key: string, target: boolean, message: string) => {
    clearOutputError(key);
    const timer = setTimeout(() => clearOutputError(key), OUTPUT_ERROR_MS);
    outputErrorsRef.current.set(key, { target, message, timer });
    setOutputErrors(new Map([...outputErrorsRef.current].map(([k, v]) => [k, v.message])));
  }, [clearOutputError]);

  // Lee las placas. Devuelve si salió bien. Nunca dos consultas a la vez: la
  // segunda espera el resultado de la que está en curso.
  const refresh = useCallback((): Promise<boolean> => {
    if (inFlightRef.current) return inFlightRef.current;
    const run = (async () => {
      try {
        const assets = await withToken(fetchDeviceAssets);
        const sig = signature(assets);
        if (sig !== lastSignatureRef.current) {
          lastSignatureRef.current = sig;
          const newDevices = assets.map((a) => toDevice(a, userId));
          const newInfos = new Map(assets.map((a) => [deviceIdOf(a), toDeviceInfo(a)]));
          devicesRef.current = newDevices;
          setDevices(newDevices);
          setDeviceInfos(newInfos);
          // Órdenes confirmadas: la placa ya reporta el estado pedido. Vale
          // también para una que se dio por fallida y llegó tarde.
          const reached = (key: string, target: boolean) => {
            const [deviceId, outputId] = key.split(':');
            const output = newInfos.get(deviceId)?.digitalOutputs?.find((o) => o.id === Number(outputId));
            return output?.state === target;
          };
          for (const [key, { target }] of [...pendingRef.current]) {
            if (reached(key, target)) clearPending(key);
          }
          for (const [key, { target }] of [...outputErrorsRef.current]) {
            if (reached(key, target)) clearOutputError(key);
          }
        }
        setIsConnected(true);
        setError(null);
        return true;
      } catch (err) {
        setIsConnected(false);
        // Sin token el aviso lo da la sesión (venció, o no hay red)
        if (err instanceof NoSessionError) {
          setError(null);
        } else {
          console.error('[OR] Error al leer las placas:', err);
          setError(CLOUD_ERROR);
        }
        return false;
      } finally {
        inFlightRef.current = null;
      }
    })();
    inFlightRef.current = run;
    return run;
  }, [userId, withToken, clearPending, clearOutputError]);

  // Sin sesión no quedan datos de nadie a la vista. Si la sesión venció se
  // dejan: el usuario vuelve a la misma pantalla después de ingresar.
  useEffect(() => {
    if (status !== 'anonymous') return;
    lastSignatureRef.current = '';
    devicesRef.current = [];
    setDevices([]);
    setDeviceInfos(new Map());
    setIsConnected(false);
    setError(null);
  }, [status]);

  // Consulta periódica, sólo con la pestaña a la vista. Si falla se espacia
  // (5, 10, 20, 30 s) y vuelve al ritmo normal apenas una sale bien, o al
  // volver la pestaña o la conexión.
  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      timer = undefined;
      let delay = POLL_INTERVAL_MS;
      if (document.visibilityState === 'visible') {
        const ok = await refresh();
        if (stopped) return;
        failures = ok ? 0 : failures + 1;
        if (!ok) delay = Math.min(POLL_MAX_INTERVAL_MS, POLL_INTERVAL_MS * 2 ** Math.min(failures - 1, 3));
      }
      timer = setTimeout(tick, delay);
    };
    const wake = () => {
      if (stopped || document.visibilityState !== 'visible' || timer === undefined) return;
      clearTimeout(timer);
      failures = 0;
      void tick();
    };
    void tick();
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    return () => {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
    };
  }, [active, refresh]);

  // Con órdenes sin confirmar, leer seguido (aunque la pestaña no esté al frente)
  const hasPending = pendingOutputs.size > 0;
  useEffect(() => {
    if (!hasPending) return;
    const id = setInterval(refresh, CONFIRM_POLL_MS);
    return () => clearInterval(id);
  }, [hasPending, refresh]);

  const controlDigitalOutput = useCallback((deviceId: string, outputId: number, state: boolean) => {
    const device = devicesRef.current.find((d) => d.device_id === deviceId);
    const key = outputKey(deviceId, outputId);
    const assetId = device?.asset_id;
    if (!device || !assetId || pendingRef.current.has(key)) return;
    clearOutputError(key);
    // Sin conexión la orden se perdería: la placa no recibe lo que se le
    // mandó mientras estaba desconectada
    if (!device.is_online) {
      failOutput(key, state, OFFLINE_HELP);
      return;
    }

    const isCurrent = () => pendingRef.current.get(key)?.timer === timer;
    const timer: ReturnType<typeof setTimeout> = setTimeout(async () => {
      await refresh();  // última lectura antes de darla por perdida
      if (!isCurrent()) return;  // confirmada
      clearPending(key);
      const online = devicesRef.current.find((d) => d.device_id === deviceId)?.is_online;
      failOutput(key, state, online
        ? 'La placa no respondió. Probá de nuevo.'
        : 'La placa perdió la conexión y la orden no llegó.');
    }, CONFIRM_TIMEOUT_MS);
    pendingRef.current.set(key, { target: state, timer });
    setPendingOutputs(new Map([...pendingRef.current].map(([k, v]) => [k, v.target])));

    withToken((token) => writeAttribute(token, assetId, `output${outputId}`, state))
      .then(refresh)
      .catch((err) => {
        if (!(err instanceof NoSessionError)) console.error('[OR] Error al controlar la salida:', err);
        if (!isCurrent()) return;
        clearPending(key);
        failOutput(key, state, err instanceof NoSessionError
          ? sessionHelp()
          : 'No se pudo enviar la orden a la nube. Probá de nuevo.');
      });
  }, [refresh, withToken, sessionHelp, clearPending, clearOutputError, failOutput]);

  const writeDeviceAttribute = useCallback(async (deviceId: string, name: string, value: unknown): Promise<WriteResult> => {
    const device = devicesRef.current.find((d) => d.device_id === deviceId);
    const assetId = device?.asset_id;
    if (!device || !assetId) return { ok: false, error: 'No se encontró la placa.' };
    if (!device.is_online) return { ok: false, error: OFFLINE_HELP };
    try {
      await withToken((token) => writeAttribute(token, assetId, name, value));
      void refresh();
      return { ok: true };
    } catch (err) {
      if (err instanceof NoSessionError) return { ok: false, error: sessionHelp() };
      console.error(`[OR] Error al escribir ${name}:`, err);
      return { ok: false, error: 'No se pudo enviar la orden a la nube. Probá de nuevo.' };
    }
  }, [refresh, withToken, sessionHelp]);

  const requestDeviceInfo = useCallback(() => { void refresh(); }, [refresh]);

  // Vincular / desvincular pasa por el servidor del portal (/api/devices/link),
  // que valida el código y opera en OpenRemote con un usuario de servicio
  const callLinkApi = useCallback(async (method: 'POST' | 'DELETE', body: object): Promise<LinkResult> => {
    const send = (token: string) => fetch('/api/devices/link', {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    try {
      const token = await getToken();
      if (!token) return { ok: false, error: sessionHelp() };
      let res = await send(token);
      // El servidor del portal no aceptó el token: renovarlo y probar una vez más
      if (res.status === 401 && (await renew(true))) {
        const fresh = await getToken();
        if (fresh) res = await send(fresh);
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const choose = data.code === 'choose_group' && Array.isArray(data.groups);
        return { ok: false, error: data.error ?? `Error ${res.status}`, ...(choose ? { groups: data.groups } : {}) };
      }
      lastSignatureRef.current = '';  // forzar a redibujar la lista
      await refresh();
      return { ok: true, name: data.name };
    } catch {
      return { ok: false, error: 'No se pudo conectar con el portal.' };
    }
  }, [refresh, getToken, renew, sessionHelp]);

  const linkDeviceByCode = useCallback(
    (code: string, groupId?: string) => callLinkApi('POST', groupId ? { code, groupId } : { code }), [callLinkApi]);

  const unlinkDevice = useCallback(async (deviceId: string): Promise<LinkResult> => {
    const device = devicesRef.current.find((d) => d.device_id === deviceId);
    if (!device?.asset_id) return { ok: false, error: 'No se encontró la placa.' };
    return callLinkApi('DELETE', { assetId: device.asset_id });
  }, [callLinkApi]);

  // Limpiar timers al desmontar
  useEffect(() => () => {
    for (const { timer } of pendingRef.current.values()) clearTimeout(timer);
    for (const { timer } of outputErrorsRef.current.values()) clearTimeout(timer);
  }, []);

  const contextValue = useMemo<DeviceContextType>(() => ({
    devices,
    deviceInfos,
    isConnected,
    error,
    pendingOutputs,
    outputErrors,
    linkDeviceByCode,
    unlinkDevice,
    getToken,
    requestDeviceInfo,
    controlDigitalOutput,
    writeDeviceAttribute,
    reconnect: requestDeviceInfo,
  }), [devices, deviceInfos, isConnected, error, pendingOutputs, outputErrors, linkDeviceByCode, unlinkDevice,
       getToken, requestDeviceInfo, controlDigitalOutput, writeDeviceAttribute]);

  return <DeviceContext.Provider value={contextValue}>{children}</DeviceContext.Provider>;
};

export const useDevices = (): DeviceContextType => {
  const context = useContext(DeviceContext);
  if (!context) throw new Error('useDevices debe usarse dentro de DeviceProvider');
  return context;
};
