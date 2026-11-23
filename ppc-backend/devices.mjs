// ppc-backend/devices.mjs
//
// Credenciales de las placas. Archivo JSON con el hash de la clave de cada una:
//
//   { "AABBCCDDEEFF": { "hash": "<sha256 de la clave>", "since": "2026-11-22" } }
//
// Las claves son aleatorias de 256 bits (no contraseñas de personas), así que
// alcanza con SHA-256: no se pueden adivinar probando. Guardar sólo el hash
// hace que el archivo, si se filtra, no sirva para conectarse.
// Lo escribe infra/factory/board.py.
import crypto from "node:crypto";
import fs from "node:fs";

const MAC = /^[0-9A-F]{12}$/;
const HASH = /^[0-9a-f]{64}$/;

export const hashKey = (key) => crypto.createHash("sha256").update(String(key)).digest("hex");

export class DeviceStore {
  constructor(file) {
    this.file = file;
    this.devices = new Map();
    this.stamp = "";
    this.refresh();
  }

  // Relee el archivo si cambió. Devuelve las MAC cuya credencial cambió o se
  // quitó. Si el archivo está ilegible conserva lo último válido y avisa: un
  // error de tipeo no tiene que desconectar a todas las placas.
  refresh() {
    let stat;
    try {
      stat = fs.statSync(this.file);
    } catch {
      if (this.stamp !== "falta") console.warn(`[MQTT] No existe ${this.file}: ninguna placa puede conectarse`);
      const removed = [...this.devices.keys()];
      this.devices.clear();
      this.stamp = "falta";
      return removed;
    }
    const stamp = `${stat.mtimeMs}:${stat.size}:${stat.ino}`;
    if (stamp === this.stamp) return [];
    this.stamp = stamp;

    let data;
    try {
      data = JSON.parse(fs.readFileSync(this.file, "utf8"));
      if (data === null || typeof data !== "object" || Array.isArray(data)) throw new Error("no es un objeto");
    } catch (err) {
      console.error(`[MQTT] ${this.file} ilegible (${err.message}): sigo con las credenciales anteriores`);
      return [];
    }
    const next = new Map();
    for (const [mac, entry] of Object.entries(data)) {
      if (MAC.test(mac) && HASH.test(entry?.hash ?? "") && entry.disabled !== true) next.set(mac, entry.hash);
      else if (entry?.disabled !== true) console.warn(`[MQTT] Credencial inválida en ${this.file}: ${mac}`);
    }
    const changed = [...this.devices].filter(([mac, hash]) => next.get(mac) !== hash).map(([mac]) => mac);
    this.devices = next;
    return changed;
  }

  // La comparación tarda lo mismo exista o no la placa
  verify(mac, key) {
    const expected = this.devices.get(mac);
    const given = Buffer.from(hashKey(key), "hex");
    const reference = Buffer.from(expected ?? "0".repeat(64), "hex");
    return crypto.timingSafeEqual(given, reference) && expected !== undefined;
  }
}
