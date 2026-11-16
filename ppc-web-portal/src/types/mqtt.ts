// Tipos de los dispositivos PPC, tal como los muestra el portal.
// Los datos vienen de OpenRemote (ver src/lib/openremote.ts).

// Tipos de dispositivo que coinciden con el firmware
export type DeviceType = 'base' | 'timer' | 'thm' | 'temp' | 'full' | 'board';

// Etapas de crecimiento VPD (del firmware VpdCalculator::stageName())
export type VpdStage =
  | 'DangerLow'
  | 'PropagationEarlyVeg'
  | 'LateVeg'
  | 'EarlyFlower'
  | 'MidLateFlower'
  | 'DangerHigh'
  | 'Unknown';

export interface Device {
  // Id del asset en OpenRemote (para escribir sus atributos)
  asset_id?: string;
  device_id: string;
  device_name: string;
  device_type: DeviceType;
  last_seen: string;
  is_online: boolean;
  first_seen: string;
  user_id?: string;
  linked_at?: string;
  linked: boolean;
}

export interface DigitalOutput {
  id: number;
  // OpenRemote no conoce el pin físico
  pin?: number;
  state: boolean;
}

export interface DeviceTime {
  time: string;
}

export interface Alarm {
  id: string;
  hour: number;
  minute: number;
  enabled: boolean;
  channel: number;
  action: 'ON' | 'OFF';
  description?: string;
}

// DeviceInfo compuesto: cada módulo aporta campos opcionales
export interface DeviceInfo {
  // Timer module
  digitalOutputs?: DigitalOutput[];
  alarms?: Alarm[];
  // THM module (DHT22)
  temperature?: number;
  humidity?: number;
  vpd?: number;
  stage?: VpdStage;
  sensorOk?: boolean;
  // TEMP module (DS18B20) — namespaced para evitar colisión con THM
  temp_temperature?: number;
  temp_sensorOk?: boolean;
  // Common
  time?: DeviceTime;
  // Metadata del backend
  _lastUpdate?: number;
  _stale?: boolean;
  _offlineSince?: number;
}
