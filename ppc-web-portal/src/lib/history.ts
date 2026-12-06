// Lectura del historial de una placa en OpenRemote, con el token del usuario.
// Las cuentas están en history-core.ts.
import { queryDatapoints } from './openremote';
import {
  eventsInWindow, mergeSeries, parseIrrigationEvents,
  type IrrigationEvent, type RangeSpec, type Sample, type TimeWindow,
} from './history-core';

export type SensorKey = 'temperature' | 'probe' | 'humidity' | 'vpd';

// Atributo de OpenRemote de cada sensor
export const SENSOR_ATTRIBUTE: Record<SensorKey, string> = {
  temperature: 'temperature',
  probe: 'probeTemperature',
  humidity: 'humidity',
  vpd: 'vpd',
};

export interface HistoryData {
  window: TimeWindow;
  range: RangeSpec;
  series: Partial<Record<SensorKey, Sample[]>>;
  // undefined: la placa no tiene registro de riegos
  irrigation?: IrrigationEvent[];
}

// Una serie resumida por tramos: promedio, mínima y máxima de cada uno
async function fetchSeries(
  token: string, assetId: string, attribute: string, range: RangeSpec, window: TimeWindow,
): Promise<Sample[]> {
  const query = (formula: string) => ({
    type: 'interval', interval: range.interval, formula, gapFill: false,
    fromTimestamp: window.from, toTimestamp: window.to,
  });
  const [avg, min, max] = await Promise.all(
    ['AVG', 'MIN', 'MAX'].map((formula) => queryDatapoints(token, assetId, attribute, query(formula))),
  );
  return mergeSeries(avg, min, max, range.bucketMs);
}

// Los riegos del período: un punto del historial por cada aviso de la placa
async function fetchIrrigation(token: string, assetId: string, window: TimeWindow): Promise<IrrigationEvent[]> {
  const points = await queryDatapoints(token, assetId, 'irrigation0Event', {
    type: 'all', fromTimestamp: window.from, toTimestamp: window.to,
  });
  return eventsInWindow(parseIrrigationEvents(points), window);
}

export async function fetchHistory(
  token: string, assetId: string, sensors: SensorKey[], withIrrigation: boolean, range: RangeSpec, window: TimeWindow,
): Promise<HistoryData> {
  const [series, irrigation] = await Promise.all([
    Promise.all(sensors.map((key) => fetchSeries(token, assetId, SENSOR_ATTRIBUTE[key], range, window))),
    withIrrigation ? fetchIrrigation(token, assetId, window) : Promise.resolve(undefined),
  ]);
  return {
    window,
    range,
    series: Object.fromEntries(sensors.map((key, i) => [key, series[i]])),
    irrigation,
  };
}
