// Tests de la ACL del broker (node --test). Levanta broker.mjs en un puerto
// aparte con credenciales de prueba; no toca el broker que esté corriendo.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import mqtt from "mqtt";

const PORT = 18883;
const URL = `mqtt://127.0.0.1:${PORT}`;
const ADMIN = { username: "test-admin", password: "test-secret" };
const DEVICE = "PPC-AABBCCDDEEFF";
const OTHER = "PPC-112233445566";

let brokerProcess;

before(async () => {
  const cwd = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  brokerProcess = spawn(process.execPath, ["broker.mjs"], {
    cwd,
    env: { ...process.env, MQTT_PORT: String(PORT), MQTT_ADMIN_USER: ADMIN.username, MQTT_ADMIN_PASSWORD: ADMIN.password },
    stdio: ["ignore", "pipe", "pipe"],
  });
  await new Promise((resolve, reject) => {
    brokerProcess.stdout.on("data", (d) => d.toString().includes("escuchando") && resolve());
    brokerProcess.on("exit", (code) => reject(new Error(`el broker terminó (${code})`)));
    setTimeout(() => reject(new Error("el broker no arrancó")), 5000);
  });
});

after(() => brokerProcess?.kill());

const clients = [];
function connect(clientId, options = {}) {
  return new Promise((resolve, reject) => {
    const c = mqtt.connect(URL, { clientId, reconnectPeriod: 0, connectTimeout: 3000, ...options });
    clients.push(c);
    c.once("connect", () => resolve(c));
    c.once("error", reject);
  });
}
after(() => clients.forEach((c) => c.end(true)));

// granted 128 = suscripción rechazada (mqtt.js v5 lo reporta como error)
async function subscribeQos(client, topic) {
  try {
    const granted = await client.subscribeAsync(topic);
    return granted[0].qos;
  } catch {
    return 128;
  }
}

// ¿Llega a "listener" un mensaje que "publisher" publica en "topic"?
async function delivered(listener, publisher, topic, payload = "x") {
  await listener.subscribeAsync(topic);
  const got = new Promise((resolve) => {
    const onMessage = (t) => { if (t === topic) { listener.off("message", onMessage); resolve(true); } };
    listener.on("message", onMessage);
    setTimeout(() => { listener.off("message", onMessage); resolve(false); }, 800);
  });
  publisher.publish(topic, payload);
  return got;
}

test("una placa entra sin credenciales con clientId PPC-<MAC>", async () => {
  await connect(DEVICE);
});

test("un cliente desconocido sin credenciales se rechaza", async () => {
  await assert.rejects(connect("intruso"), (err) => err.code === 5);
});

test("credenciales admin incorrectas se rechazan", async () => {
  await assert.rejects(connect("debug", { username: ADMIN.username, password: "mal" }), (err) => err.code === 4);
});

test("la placa publica sus propios tópicos permitidos", async () => {
  const admin = await connect("admin-1", ADMIN);
  const device = await connect(DEVICE);
  for (const action of ["presence", "info", "control_response", "link_code"]) {
    assert.equal(await delivered(admin, device, `devices/AABBCCDDEEFF/${action}`), true, action);
  }
});

test("la placa no puede publicar control ni en tópicos de otra placa", async () => {
  const admin = await connect("admin-2", ADMIN);
  const device = await connect(DEVICE);
  assert.equal(await delivered(admin, device, "devices/AABBCCDDEEFF/control"), false);
  assert.equal(await delivered(admin, device, "devices/112233445566/info"), false);
  assert.equal(await delivered(admin, device, "otra/cosa"), false);
});

test("la placa recibe órdenes en su tópico de control", async () => {
  const admin = await connect("admin-3", ADMIN);
  const device = await connect(DEVICE);
  assert.equal(await delivered(device, admin, "devices/AABBCCDDEEFF/control", '{"state":true}'), true);
});

test("la placa no puede suscribirse a otras placas ni con comodines", async () => {
  const device = await connect(OTHER);
  assert.equal(await subscribeQos(device, "devices/112233445566/control"), 0);
  assert.equal(await subscribeQos(device, "devices/AABBCCDDEEFF/info"), 128);
  assert.equal(await subscribeQos(device, "devices/#"), 128);
  assert.equal(await subscribeQos(device, "#"), 128);
});

test("el admin puede suscribirse a todo", async () => {
  const admin = await connect("admin-4", ADMIN);
  assert.equal(await subscribeQos(admin, "devices/#"), 0);
});
