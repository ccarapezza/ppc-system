const API_HOST = import.meta.env.MODE === 'development' ? import.meta.env.VITE_API_HOST : location.origin;

const API_ENDPOINTS = {
    WIFI_STATUS: '/wifi-status',
    WIFI_SCAN: '/wifi-scan',
    WIFI_CONNECT: '/wifi-connect',
    WIFI_DISCONNECT: '/wifi-disconnect',
    GET_TIME: '/get-time',
    CLOCK_STATUS: '/clock-status',
    SET_CLOCK: '/set-clock',
    GET_DIGITAL_OUTPUTS: '/digital-outputs',
    GET_DIGITAL_OUTPUT: '/digital-output',
    GET_ALARMS: '/alarms',
    CREATE_ALARM: '/alarm',
    CREATE_ALARM_ON_OFF: '/alarm-on-off',
    ENABLE_ALARM: '/alarm-enable',
    SET_ALARM_DAYS: '/alarm-days',
    THM_READINGS: '/thm/readings',
    TEMP_READINGS: '/temp/readings',
    IRRIGATION: '/irrigation',
    IRRIGATION_START: '/irrigation/start',
    IRRIGATION_STOP: '/irrigation/stop',
    IRRIGATION_CONFIG: '/irrigation/config',
};

// Error de la placa con su código: un 404 en una lectura quiere decir que la
// placa no tiene ese módulo (por ejemplo, una placa sin sonda)
export class HttpError extends Error {
    status: number;
    constructor(status: number, statusText: string) {
        super(`HTTP ${status} ${statusText}`);
        this.status = status;
    }
}

async function getJson<T>(path: string): Promise<T> {
    const response = await fetch(new URL(path, API_HOST));
    if (!response.ok) throw new HttpError(response.status, response.statusText);
    return response.json();
}

export interface DigitalOutputState {
    id: number;
    pin: number;
    state: boolean;
}

export interface AlarmInfo {
    name: string;
    hour: number;
    minute: number;
    executed: boolean;
    enabled: boolean;
    extraParams: number[];   // [canal desde 1, 1 enciende / 0 apaga]
    daysOfWeek: boolean[];   // índice 0 = domingo
}

export interface ThmReadings {
    temperature: number;
    humidity: number;
    vpd: number;
    stage: string;
    sensorOk: boolean;
}

export interface TempReadings {
    temperature: number;
    sensorOk: boolean;
}

// Riego por pulsos del canal 1 (docs/riego/spec-1.4.md)
export interface IrrigationState {
    channel: number;         // 0 = canal 1
    active: boolean;
    total: number;           // s del pulso en curso (0 sin pulso)
    remaining: number;
    elapsed: number;
    lph: number;             // caudal de cada gotero, L/h
    drippers: number;
    maxSeconds: number;
    last: {
        planned: number;
        elapsed: number;
        result: 'none' | 'ok' | 'stopped' | 'interrupted' | 'guard' | 'restart';
        at?: number;         // inicio, época Unix
        seq?: number;        // número del riego en el registro de la placa (1.5+)
        mode?: 'pulse' | 'direct';
        source?: 'manual' | 'schedule';
    };
}

export interface IrrigationReply {
    success: boolean;
    message?: string;
    irrigation: IrrigationState;
}

async function postForm<T>(path: string, fields: Record<string, string | number>): Promise<T> {
    const formData = new FormData();
    for (const [name, value] of Object.entries(fields)) formData.append(name, String(value));
    const response = await fetch(new URL(path, API_HOST), { method: 'POST', body: formData });
    if (!response.ok) throw new HttpError(response.status, response.statusText);
    return response.json();
}

export class PpcApi {

    static async getTime() {
        const response = await fetch(new URL(API_ENDPOINTS.GET_TIME, API_HOST));
        return response.json();
    }

    static async getWifiStatus() {
        const response = await fetch(new URL(API_ENDPOINTS.WIFI_STATUS, API_HOST));
        //responseNotOk(response);
        return response.json();
    }

    static async getWifiScan() {
        const response = await fetch(new URL(API_ENDPOINTS.WIFI_SCAN, API_HOST));
        return response.json();
    }

    static async connectWifi(ssid: string, password: string) {
        const formData = new FormData();
        formData.append("ssid", ssid);
        formData.append("password", password);
        const response = await fetch(new URL(API_ENDPOINTS.WIFI_CONNECT, API_HOST), {
            method: 'POST',
            body: formData
        });
        return response.json();
    }

    static async disconnectWifi() {
        const response = await fetch(new URL(API_ENDPOINTS.WIFI_DISCONNECT, API_HOST), {
            method: 'POST'
        });
        return response.json();
    }

    static async getClockStatus() {
        const response = await fetch(new URL(API_ENDPOINTS.CLOCK_STATUS, API_HOST));
        return response.json();
    }

    static async setClockNtp(timezoneOffset: number) {
        const formData = new FormData();
        formData.append('mode', 'ntp');
        formData.append('timezone', String(timezoneOffset));
        const response = await fetch(new URL(API_ENDPOINTS.SET_CLOCK, API_HOST), {
            method: 'POST',
            body: formData,
        });
        return response.json();
    }

    static async setClockManual(year: number, month: number, day: number,
                                hour: number, minute: number, second: number) {
        const formData = new FormData();
        formData.append('mode', 'manual');
        formData.append('year', String(year));
        formData.append('month', String(month));
        formData.append('day', String(day));
        formData.append('hour', String(hour));
        formData.append('minute', String(minute));
        formData.append('second', String(second));
        const response = await fetch(new URL(API_ENDPOINTS.SET_CLOCK, API_HOST), {
            method: 'POST',
            body: formData,
        });
        return response.json();
    }

    static async getDigitalOutputs() {
        const response = await fetch(new URL(API_ENDPOINTS.GET_DIGITAL_OUTPUTS, API_HOST));
        return response.json();
    }

    static async getDigitalOutput(pin: number) {
        const response = await fetch(new URL(`${API_ENDPOINTS.GET_DIGITAL_OUTPUT}?id=${pin}`, API_HOST));
        return response.json();
    }

    static async setDigitalOutput(pin: number, state: boolean) {
        const formData = new FormData();
        formData.append("id", String(pin));
        formData.append("state", String(state));

        const response = await fetch(new URL(`${API_ENDPOINTS.GET_DIGITAL_OUTPUT}`, API_HOST), {
            method: 'POST',
            body: formData
        });
        return response.json();
    }

    static async getAlarms() {
        const response = await fetch(new URL(API_ENDPOINTS.GET_ALARMS, API_HOST));
        return response.json();
    }

    static async createAlarm(alarm: {
        name: string,
        hour: number,
        minute: number,
        channel: number,
        action: boolean,
        days?: boolean[],  // Añadir parámetro opcional de días
    }) {
        const formData = new FormData();
        formData.append("name", alarm.name);
        formData.append("hour", String(alarm.hour));
        formData.append("minute", String(alarm.minute));
        formData.append("channel", String(alarm.channel));
        formData.append("action", String(alarm.action ? 1 : 0));
        
        // Si se proporcionan los días, los agregamos al formData
        if (alarm.days && alarm.days.length === 7) {
            formData.append("days", alarm.days.map(day => day ? '1' : '0').join(','));
        }
        
        const response = await fetch(new URL(API_ENDPOINTS.CREATE_ALARM, API_HOST), {
            method: 'POST',
            body: formData
        });
        return response.json();
    }

    static async enableAlarm(name: string, enabled: boolean) {
        const formData = new FormData();
        formData.append("name", name);
        formData.append("enabled", String(enabled ? 1 : 0));
        const response = await fetch(new URL(API_ENDPOINTS.ENABLE_ALARM, API_HOST), {
            method: 'POST',
            body: formData
        });
        return response.json();
    }

    static async setAlarmDays(name: string, days: boolean[]) {
        const formData = new FormData();
        formData.append("name", name);
        formData.append("days", days.map(day => day ? '1' : '0').join(','));
        const response = await fetch(new URL(API_ENDPOINTS.SET_ALARM_DAYS, API_HOST), {
            method: 'POST',
            body: formData
        });
        return response.json();
    }

    static async getThmReadings(): Promise<ThmReadings> {
        return getJson<ThmReadings>(API_ENDPOINTS.THM_READINGS);
    }

    static async getTempReadings(): Promise<TempReadings> {
        return getJson<TempReadings>(API_ENDPOINTS.TEMP_READINGS);
    }

    // Riego: un 404 quiere decir que la placa no riega por pulsos
    static async getIrrigation(): Promise<IrrigationState> {
        return getJson<IrrigationState>(API_ENDPOINTS.IRRIGATION);
    }

    // Arranca un pulso, por tiempo o por cantidad (mL por gotero)
    static async startIrrigation(amount: { seconds: number } | { ml: number }): Promise<IrrigationReply> {
        return postForm<IrrigationReply>(API_ENDPOINTS.IRRIGATION_START, amount);
    }

    static async stopIrrigation(): Promise<IrrigationReply> {
        return postForm<IrrigationReply>(API_ENDPOINTS.IRRIGATION_STOP, {});
    }

    static async setIrrigationConfig(config: { lph?: number; drippers?: number }): Promise<IrrigationReply> {
        const fields: Record<string, number> = {};
        if (config.lph !== undefined) fields.lph = config.lph;
        if (config.drippers !== undefined) fields.drippers = config.drippers;
        return postForm<IrrigationReply>(API_ENDPOINTS.IRRIGATION_CONFIG, fields);
    }

    // Todas las salidas que maneja la placa, con su estado
    static async getOutputs(): Promise<DigitalOutputState[]> {
        const body = await getJson<{ outputs?: DigitalOutputState[] }>(API_ENDPOINTS.GET_DIGITAL_OUTPUTS);
        return body.outputs ?? [];
    }

    static async createAlarmOnOff(alarm: {
        name: string,
        onHour: number,
        onMinute: number,
        offHour: number,
        offMinute: number,
        channel: number,
        days?: boolean[],  // Optional days parameter
    }) {
        const formData = new FormData();
        formData.append("name", alarm.name);
        formData.append("onHour", String(alarm.onHour));
        formData.append("onMinute", String(alarm.onMinute));
        formData.append("offHour", String(alarm.offHour));
        formData.append("offMinute", String(alarm.offMinute));
        formData.append("channel", String(alarm.channel));
        
        // If days are provided, add them to formData
        if (alarm.days && alarm.days.length === 7) {
            formData.append("days", alarm.days.map(day => day ? '1' : '0').join(','));
        }
        
        const response = await fetch(new URL(API_ENDPOINTS.CREATE_ALARM_ON_OFF, API_HOST), {
            method: 'POST',
            body: formData
        });
        return response.json();
    }
}