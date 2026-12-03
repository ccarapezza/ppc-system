'use client';

import { Panel, Reading, SensorError, number } from './Panel';

interface TempPanelProps {
  title?: string;
  temperature?: number;
  sensorOk?: boolean;
}

export const TempPanel: React.FC<TempPanelProps> = ({ title = 'Temperatura', temperature, sensorOk }) => {
  if (sensorOk === false) return <SensorError title={title} />;

  return (
    <Panel title={title} aside="Sensor DS18B20">
      <div className="grid gap-3 sm:grid-cols-3">
        <Reading label="Temperatura" value={temperature === undefined ? undefined : number(1).format(temperature)} unit="°C" />
      </div>
    </Panel>
  );
};
