// ppc-backend/broker.mjs
//
// Broker MQTT de las placas PPC (Aedes). Es lo único que queda del backend
// viejo: usuarios, vinculación y datos viven en OpenRemote, que lee las
// placas con su MQTT Agent conectado a este broker (PoC opción A). En la
// Fase 2 las placas hablan directo con el broker de OpenRemote y esto se va.
//
// ACL:
// - Una placa entra con clientId PPC-<MAC> sin credenciales. Sólo puede
//   publicar presence/info/control_response/link_code y suscribirse dentro
//   de devices/<MAC>/.
// - Un cliente con MQTT_ADMIN_USER / MQTT_ADMIN_PASSWORD (.env) tiene acceso
//   total: el MQTT Agent de OpenRemote y debug con MQTT Explorer.
// - Cualquier otro cliente se rechaza.
// Limitación conocida: no autentica a la placa. Quien conozca una MAC puede
// hacerse pasar por ella (y desconectarla). Lo cierran las credenciales por
// placa.
import "dotenv/config";
import crypto from "node:crypto";
import net from "node:net";
import aedes from "aedes";

const MQTT_PORT = Number(process.env.MQTT_PORT || 1883);
const MQTT_ADMIN_USER = process.env.MQTT_ADMIN_USER || "";
const MQTT_ADMIN_PASSWORD = process.env.MQTT_ADMIN_PASSWORD || "";

const DEVICE_CLIENT_ID = /^PPC-([0-9A-F]{12})$/i;
const DEVICE_PUBLISH_ACTIONS = new Set(["presence", "info", "control_response", "link_code"]);

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

function deviceIdOfClient(client) {
  const match = client && DEVICE_CLIENT_ID.exec(client.id);
  return match ? match[1].toUpperCase() : null;
}

function authError(returnCode, message) {
  const err = new Error(message);
  err.returnCode = returnCode; // 4 = usuario/clave inválidos, 5 = no autorizado
  return err;
}

const broker = aedes({
  authenticate(client, username, password, callback) {
    if (username) {
      const valid = MQTT_ADMIN_USER && MQTT_ADMIN_PASSWORD &&
        safeEqual(username, MQTT_ADMIN_USER) &&
        safeEqual(password ? password.toString() : "", MQTT_ADMIN_PASSWORD);
      if (valid) {
        client.ppcAdmin = true;
        return callback(null, true);
      }
      console.warn(`[MQTT] Rechazado: credenciales inválidas (clientId ${client.id})`);
      return callback(authError(4, "Bad username or password"), false);
    }
    if (deviceIdOfClient(client)) return callback(null, true);
    console.warn(`[MQTT] Rechazado: ${client.id} no es una placa y no trae credenciales`);
    return callback(authError(5, "Not authorized"), false);
  },

  authorizePublish(client, packet, callback) {
    if (!client || client.ppcAdmin) return callback(null);
    const deviceId = deviceIdOfClient(client);
    const parts = packet.topic.split("/");
    const allowed = deviceId && parts.length === 3 &&
      parts[0] === "devices" &&
      parts[1].toUpperCase() === deviceId &&
      DEVICE_PUBLISH_ACTIONS.has(parts[2]);
    if (allowed) return callback(null);
    console.warn(`[MQTT] Publish denegado: ${client.id} -> ${packet.topic}`);
    return callback(new Error("Publish no autorizado"));
  },

  authorizeSubscribe(client, sub, callback) {
    if (client.ppcAdmin) return callback(null, sub);
    const deviceId = deviceIdOfClient(client);
    const parts = sub.topic.split("/");
    const allowed = deviceId && parts.length === 3 &&
      parts[0] === "devices" &&
      parts[1].toUpperCase() === deviceId;
    if (allowed) return callback(null, sub);
    console.warn(`[MQTT] Suscripción denegada: ${client.id} -> ${sub.topic}`);
    return callback(null, null); // el cliente recibe granted=128
  },
});

broker.on("client", (client) => {
  console.log(`[MQTT] Conectado: ${client.id}${client.ppcAdmin ? " (admin)" : ""}`);
});
broker.on("clientDisconnect", (client) => {
  console.log(`[MQTT] Desconectado: ${client.id}`);
});

const server = net.createServer(broker.handle);
server.listen(MQTT_PORT, () => {
  console.log(`[MQTT] Broker PPC escuchando en el puerto ${MQTT_PORT}`);
  if (!MQTT_ADMIN_USER || !MQTT_ADMIN_PASSWORD) {
    console.warn("[MQTT] Sin MQTT_ADMIN_USER/MQTT_ADMIN_PASSWORD: sólo pueden conectarse placas");
  }
});

function shutdown() {
  console.log("[MQTT] Cerrando...");
  server.close();
  broker.close(() => process.exit(0));
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
