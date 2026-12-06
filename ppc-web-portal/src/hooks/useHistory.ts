'use client';

// Carga el historial de una placa para el período elegido y lo mantiene al
// día. Mientras recarga (otro período, o el refresco periódico) deja a la
// vista lo anterior: `stale` avisa que lo que se ve es del período de antes.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useDevices } from '@/contexts/DeviceContext';
import { fetchHistory, type HistoryData, type SensorKey } from '@/lib/history';
import { RANGES, windowFor, type RangeKey } from '@/lib/history-core';

// Cada cuánto se vuelve a leer con la pantalla a la vista
const REFRESH_MS = 5 * 60_000;

export interface HistoryState {
  data: HistoryData | null;
  loading: boolean;
  // Lo que se ve es de otro período: se está cargando el elegido
  stale: boolean;
  error: string | null;
  reload: () => void;
}

// reloadTick: al cambiar, se vuelve a leer (el botón «Actualizar»)
export function useHistory(
  assetId: string, sensors: SensorKey[], withIrrigation: boolean, rangeKey: RangeKey, reloadTick = 0,
): HistoryState {
  const { getToken } = useDevices();
  const [data, setData] = useState<HistoryData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Para descartar la respuesta de una carga que ya no interesa
  const generation = useRef(0);
  const sensorKey = sensors.join(',');

  const load = useCallback(async () => {
    const mine = ++generation.current;
    setLoading(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('sin sesión');
      const range = RANGES[rangeKey];
      const loaded = await fetchHistory(
        token, assetId, sensorKey ? (sensorKey.split(',') as SensorKey[]) : [], withIrrigation, range, windowFor(range, Date.now()),
      );
      if (mine !== generation.current) return;
      setData(loaded);
      setError(null);
    } catch (err) {
      if (mine !== generation.current) return;
      console.error('[historial] No se pudo leer:', err);
      setError('No se pudo leer el historial. Revisá tu conexión y probá de nuevo.');
    } finally {
      if (mine === generation.current) setLoading(false);
    }
  }, [assetId, sensorKey, withIrrigation, rangeKey, getToken]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load, reloadTick]);

  return {
    data,
    loading,
    stale: data !== null && data.range.key !== rangeKey,
    error,
    reload: load,
  };
}
