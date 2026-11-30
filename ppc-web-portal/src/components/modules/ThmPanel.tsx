'use client';

import type { VpdStage } from '@/types/mqtt';
import { Panel, Reading, SensorError, number } from './Panel';

interface ThmPanelProps {
  temperature?: number;
  humidity?: number;
  vpd?: number;
  stage?: VpdStage;
  sensorOk?: boolean;
}

const stageConfig: Record<VpdStage, { label: string; tone: 'danger' | 'ok' | 'unknown' }> = {
  DangerLow: { label: 'Peligro: VPD muy bajo', tone: 'danger' },
  PropagationEarlyVeg: { label: 'Propagación / vegetativo temprano', tone: 'ok' },
  LateVeg: { label: 'Vegetativo tardío', tone: 'ok' },
  EarlyFlower: { label: 'Floración temprana', tone: 'ok' },
  MidLateFlower: { label: 'Floración media / tardía', tone: 'ok' },
  DangerHigh: { label: 'Peligro: VPD muy alto', tone: 'danger' },
  Unknown: { label: 'Sin datos', tone: 'unknown' },
};

const toneClass = { danger: 'bg-danger', ok: 'bg-online', unknown: 'bg-ink/25' };

export const ThmPanel: React.FC<ThmPanelProps> = ({ temperature, humidity, vpd, stage, sensorOk }) => {
  if (sensorOk === false) return <SensorError title="Clima" />;

  // Sin etapa calculada no hay nada útil que decir
  const stageInfo = stage && stage !== 'Unknown' ? stageConfig[stage] ?? null : null;

  return (
    <Panel title="Clima" aside="Sensor DHT22">
      <div className="grid gap-3 sm:grid-cols-3">
        <Reading label="Temperatura" value={temperature === undefined ? undefined : number(1).format(temperature)} unit="°C" />
        <Reading label="Humedad" value={humidity === undefined ? undefined : number(0).format(humidity)} unit="%" />
        <Reading label="VPD" value={vpd === undefined ? undefined : number(2).format(vpd)} unit="kPa" />
      </div>

      {stageInfo && (
        <p className="mt-4 flex items-center gap-2 text-[15px]">
          <span className={`size-2.5 shrink-0 rounded-full ${toneClass[stageInfo.tone]}`} aria-hidden />
          <span className="text-ink-soft">El VPD actual corresponde a</span>
          <span className={`font-semibold ${stageInfo.tone === 'danger' ? 'text-danger' : ''}`}>{stageInfo.label}</span>
        </p>
      )}
    </Panel>
  );
};
