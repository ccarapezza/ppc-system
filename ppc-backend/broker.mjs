// ppc-backend/broker.mjs
//
// Broker MQTT de las placas PPC (Aedes). Usuarios, vinculación y datos viven
// en OpenRemote, que lee las placas con su MQTT Agent conectado a este broker.
//
// Dos entradas:
// - TLS (MQTT_TLS_PORT), lo único que sale a la red: sólo placas. Cada una
//   entra con clientId PPC-<MAC>, usuario <MAC> y SU clave (devices.json).
// - Sin cifrar (MQTT_PORT), sólo en MQTT_BIND (127.0.0.1): sólo administración,
//   con MQTT_ADMIN_USER / MQTT_ADMIN_PASSWORD. Es para el MQTT Agent de
//   OpenRemote y para depurar con MQTT Explorer.
//
// Una placa sólo puede publicar presence/info/control_response/link_code y
// suscribirse dentro de devices/<su MAC>/.
import "dotenv/config";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import tls from "node:tls";
import { fileURLToPath } from "node:url";
import aedes from "aedes";
import { DeviceStore } from "./devices.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MQTT_PORT = Number(process.env.MQTT_PORT || 1883);
const MQTT_BIND = process.env.MQTT_BIND || "127.0.0.1";
const MQTT_TLS_PORT = Number(process.env.MQTT_TLS_PORT || 8883);
const MQTT_TLS_CERT = path.resolve(HERE, process.env.MQTT_TLS_CERT || "../infra/hawkbit/certs/server.pem");
const MQTT_TLS_KEY = path.resolve(HERE, process.env.MQTT_TLS_KEY || "../infra/hawkbit/certs/server.key");
const MQTT_DEVICES_FILE = path.resolve(HERE, process.env.MQTT_DEVICES_FILE || "devices.json");
const MQTT_ADMIN_USER = process.env.MQTT_ADMIN_USER || "";
const MQTT_ADMIN_PASSWORD = process.env.MQTT_ADMIN_PASSWORD || "";

const DEVICE_CLIENT_ID = /^PPC-([0-9A-F]{12})$/;
const DEVICE_PUBLISH_ACTIONS = new Set(["presence", "info", "control_response", "link_code"]);

const devices = new DeviceStore(MQTT_DEVICES_FILE);

function safeEqual(a, b) {
  const hash = (s) => crypto.createHash("sha256").update(String(s)).digest();
  return crypto.timingSafeEqual(hash(a), hash(b));
}

function authError(returnCode, message) {
  const err = new Error(message);
  err.returnCode = returnCode; // 4 = usuario/clave inválidos, 5 = no autorizado
  return err;
}

const broker = aedes({
  authenticate(client, username, password, callback) {
    const user = username ?? "";
    const secret = password ? password.toString() : "";
    const reject = (code, reason) => {
      console.warn(`[MQTT] Rechazado ${client.id}: ${reason}`);
      callback(authError(code, "Not authorized"), false);
    };

    if (client.conn.encrypted) {
      const mac = DEVICE_CLIENT_ID.exec(client.id)?.[1];
      if (!mac || user !== mac) return reject(5, "por TLS sólo entran placas, con su propia identidad");
      devices.refresh();
      if (!devices.verify(mac, secret)) return reject(4, "credencial de placa inválida");
      client.ppcDevice = mac;
      return callback(null, true);
    }

    if (DEVICE_CLIENT_ID.test(client.id.toUpperCase())) return reject(5, "una placa tiene que entrar por TLS");
    const valid = MQTT_ADMIN_USER && MQTT_ADMIN_PASSWORD &&
      safeEqual(user, MQTT_ADMIN_USER) && safeEqual(secret, MQTT_ADMIN_PASSWORD);
    if (!valid) return reject(4, "credencial de administración inválida");
    client.ppcAdmin = true;
    callback(null, true);
  },

  authorizePublish(client, packet, callback) {
    if (!client || client.ppcAdmin) return callback(null);
    const parts = packet.topic.split("/");
    const allowed = client.ppcDevice && parts.length === 3 &&
      parts[0] === "devices" && parts[1] === client.ppcDevice && DEVICE_PUBLISH_ACTIONS.has(parts[2]);
    if (allowed) return callback(null);
    console.warn(`[MQTT] Publish denegado: ${client.id} -> ${packet.topic}`);
    return callback(new Error("Publish no autorizado"));
  },

  authorizeSubscribe(client, sub, callback) {
    if (client.ppcAdmin) return callback(null, sub);
    const parts = sub.topic.split("/");
    const allowed = client.ppcDevice && parts.length === 3 &&
      parts[0] === "devices" && parts[1] === client.ppcDevice;
    if (allowed) return callback(null, sub);
    console.warn(`[MQTT] Suscripción denegada: ${client.id} -> ${sub.topic}`);
    return callback(null, null); // el cliente recibe granted=128
  },
});

const connected = new Map(); // MAC -> cliente
broker.on("client", (client) => {
  if (client.ppcDevice) connected.set(client.ppcDevice, client);
  console.log(`[MQTT] Conectado: ${client.id}${client.ppcAdmin ? " (admin)" : ""}`);
});
broker.on("clientDisconnect", (client) => {
  if (connected.get(client.ppcDevice) === client) connected.delete(client.ppcDevice);
  console.log(`[MQTT] Desconectado: ${client.id}`);
});

// Una credencial cambiada o dada de baja corta la conexión que la usaba
const watcher = setInterval(() => {
  for (const mac of devices.refresh()) {
    const client = connected.get(mac);
    if (!client) continue;
    console.warn(`[MQTT] Credencial de ${mac} cambiada o dada de baja: lo desconecto`);
    client.close();
  }
}, 2000);

const plain = net.createServer(broker.handle);
plain.listen(MQTT_PORT, MQTT_BIND, () => {
  console.log(`[MQTT] Administración en ${MQTT_BIND}:${MQTT_PORT}`);
  if (!MQTT_ADMIN_USER || !MQTT_ADMIN_PASSWORD) {
    console.warn("[MQTT] Sin MQTT_ADMIN_USER/MQTT_ADMIN_PASSWORD: OpenRemote no puede conectarse");
  }
});

const loadCert = () => ({ cert: fs.readFileSync(MQTT_TLS_CERT), key: fs.readFileSync(MQTT_TLS_KEY) });
const secure = tls.createServer({ ...loadCert(), minVersion: "TLSv1.2", handshakeTimeout: 20000 }, broker.handle);
secure.on("tlsClientError", (err, socket) => console.warn(`[MQTT] TLS ${socket.remoteAddress ?? ""}: ${err.code ?? err.message}`));
secure.listen(MQTT_TLS_PORT, () => console.log(`[MQTT] Placas por TLS en el puerto ${MQTT_TLS_PORT} (${devices.devices.size} con credencial)`));

// Al renovar el certificado se toma solo, sin cortar las conexiones
let certStamp = fs.statSync(MQTT_TLS_CERT).mtimeMs;
const certWatcher = setInterval(() => {
  try {
    const stamp = fs.statSync(MQTT_TLS_CERT).mtimeMs;
    if (stamp === certStamp) return;
    secure.setSecureContext({ ...loadCert(), minVersion: "TLSv1.2" });
    certStamp = stamp;
    console.log("[MQTT] Certificado renovado");
  } catch (err) {
    console.error(`[MQTT] No se pudo leer el certificado nuevo: ${err.message}`);
  }
}, 60000);

function shutdown() {
  console.log("[MQTT] Cerrando...");
  clearInterval(watcher);
  clearInterval(certWatcher);
  plain.close();
  secure.close();
  broker.close(() => process.exit(0));
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
