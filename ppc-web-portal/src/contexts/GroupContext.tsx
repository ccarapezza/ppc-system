'use client';

// Los grupos de quien tiene la sesión: en cuáles está, con qué rol y qué
// placas tiene cada uno. Los lleva el servidor del portal (/api/groups).
//
// Si esa consulta falla, «Mis placas» sigue mostrando las placas (vienen de
// OpenRemote), sólo que sin agrupar.
import React, {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, ReactNode,
} from 'react';
import { useDevices } from '@/contexts/DeviceContext';
import { useSession } from '@/contexts/SessionContext';
import { portalRequest } from '@/lib/portal-api';
import type { ApiResult } from '@/lib/portal-api';

export type Role = 'owner' | 'member';

export interface Group {
  id: string;
  name: string;
  role: Role;
  // Cuántas personas tiene
  members: number;
  // Ids de sus placas en OpenRemote (Device.asset_id)
  boards: string[];
}

interface GroupContextType {
  groups: Group[];
  // Ya se leyeron al menos una vez
  loaded: boolean;
  // La última lectura falló: lo que hay puede estar viejo
  failed: boolean;
  refresh: () => Promise<boolean>;
  // Pedido al servidor del portal con la sesión de quien está
  request: <T>(method: string, path: string, body?: object) => Promise<ApiResult<T>>;
}

const GroupContext = createContext<GroupContextType | null>(null);

// Cada cuánto se vuelven a leer, con la pestaña a la vista. Lo que hace otra
// persona (sumarme a un grupo, cambiarme el rol) se ve a lo sumo en este tiempo.
const REFRESH_MS = 60_000;

const signature = (groups: Group[]) => JSON.stringify(groups.map((g) => [g.id, g.name, g.role, g.members, g.boards]));

export function GroupProvider({ children }: { children: ReactNode }) {
  const { status, user, getToken, renew } = useSession();
  const { devices } = useDevices();
  const active = status === 'ok' || status === 'recovering';
  const userId = user?.sub;
  const [groups, setGroups] = useState<Group[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const lastSignature = useRef('');
  const inFlight = useRef<Promise<boolean> | null>(null);
  // Cambia con cada cuenta: lo que llegue tarde de la anterior se descarta
  const epoch = useRef(0);

  const request = useCallback(
    <T,>(method: string, path: string, body?: object) => portalRequest<T>({ getToken, renew }, method, path, body),
    [getToken, renew],
  );

  const refresh = useCallback((): Promise<boolean> => {
    if (inFlight.current) return inFlight.current;
    const started = epoch.current;
    const run = (async () => {
      const result = await request<{ groups: Group[] }>('GET', '/api/groups');
      if (started !== epoch.current) return false;
      if (!result.ok || !Array.isArray(result.data.groups)) {
        setFailed(true);
        return false;
      }
      const next = result.data.groups;
      const sig = signature(next);
      if (sig !== lastSignature.current) {
        lastSignature.current = sig;
        setGroups(next);
      }
      setLoaded(true);
      setFailed(false);
      return true;
    })().finally(() => {
      if (inFlight.current === run) inFlight.current = null;
    });
    inFlight.current = run;
    return run;
  }, [request]);

  // Otra cuenta, o ninguna: no queda nada de la anterior
  useEffect(() => {
    epoch.current += 1;
    inFlight.current = null;
    lastSignature.current = '';
    setGroups([]);
    setLoaded(false);
    setFailed(false);
  }, [userId]);

  // Se leen al entrar, cada tanto, al volver a la pestaña, y cuando cambian
  // las placas que se ven (se vinculó o desvinculó una, o me sumaron a un grupo)
  const boardsSeen = useMemo(() => devices.map((d) => d.asset_id ?? '').sort().join(' '), [devices]);
  useEffect(() => {
    if (!active || !userId) return;
    void refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, REFRESH_MS);
    const wake = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', wake);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [active, userId, boardsSeen, refresh]);

  const value = useMemo<GroupContextType>(
    () => ({ groups, loaded, failed, refresh, request }),
    [groups, loaded, failed, refresh, request],
  );
  return <GroupContext.Provider value={value}>{children}</GroupContext.Provider>;
}

export function useGroups(): GroupContextType {
  const context = useContext(GroupContext);
  if (!context) throw new Error('useGroups debe usarse dentro de GroupProvider');
  return context;
}
