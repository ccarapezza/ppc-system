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

// Cómo terminó un pulso de riego (del firmware, irrigation::resultName)
export type IrrigationResult = 'none' | 'ok' | 'stopped' | 'interrupted' | 'guard' | 'restart';

// Riego por pulsos de un canal (firmware 1.4+, docs/riego/spec-1.4.md)
export interface Irrigation {
  // 0 = canal 1
  channel: number;
  // Segundos del pulso en curso; 0 = no está regando
  total: number;
  // Segundos que faltaban cuando la placa lo informó (remainingAt, en ms)
  remaining: number;
  remainingAt?: number;
  // Ajustes del canal: caudal de cada gotero (L/h) y cantidad de goteros
  lph: number;
  drippers: number;
  last?: {
    planned: number;
    elapsed: number;
    result: IrrigationResult;
    // Inicio del pulso, época Unix en segundos
    at?: number;
    // Firmware 1.5+: quién lo pidió y cómo (un pulso, o la salida encendida
    // sin tiempo de corte)
    source?: 'manual' | 'schedule';
    mode?: 'pulse' | 'direct';
  };
}

// Qué guarda la nube de esta placa, para armar el historial
export interface HistorySources {
  temperature: boolean;
  probe: boolean;
  humidity: boolean;
  vpd: boolean;
  irrigation: boolean;
}

// DeviceInfo compuesto: cada módulo aporta campos opcionales
export interface DeviceInfo {
  // Timer module
  digitalOutputs?: DigitalOutput[];
  alarms?: Alarm[];
  // Irrigation module
  irrigation?: Irrigation;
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
  // Versión del firmware que informó la placa
  firmware?: string;
  history?: HistorySources;
  // Metadata del backend
  _lastUpdate?: number;
  _stale?: boolean;
  _offlineSince?: number;
}
