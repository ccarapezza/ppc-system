'use client';

import { Panel, Reading, SensorError, number } from './Panel';

interface TempPanelProps {
  temperature?: number;
  sensorOk?: boolean;
}

export const TempPanel: React.FC<TempPanelProps> = ({ temperature, sensorOk }) => {
  if (sensorOk === false) return <SensorError title="Temperatura" />;

  return (
    <Panel title="Temperatura" aside="Sensor DS18B20">
      <div className="grid gap-3 sm:grid-cols-3">
        <Reading label="Temperatura" value={temperature === undefined ? undefined : number(1).format(temperature)} unit="°C" />
      </div>
    </Panel>
  );
};
