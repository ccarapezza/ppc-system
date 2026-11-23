// Tests del broker (pnpm test). Levanta broker.mjs en puertos aparte, con
// certificados y credenciales descartables; no toca el que esté corriendo.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import mqtt from "mqtt";
import { DeviceStore, hashKey } from "../devices.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "ppc-broker-"));
const PORT = 18883;
const TLS_PORT = 18884;
const ADMIN = { username: "test-admin", password: "test-secret" };
const A = "AABBCCDDEEFF";
const B = "112233445566";
const KEY = { [A]: crypto.randomBytes(32).toString("hex"), [B]: crypto.randomBytes(32).toString("hex") };
const DEVICES = path.join(TMP, "devices.json");

const writeDevices = (entries) => {
  fs.writeFileSync(DEVICES + ".tmp", typeof entries === "string" ? entries : JSON.stringify(entries));
  fs.renameSync(DEVICES + ".tmp", DEVICES);
};
const entry = (key) => ({ hash: hashKey(key) });
const both = () => ({ [A]: entry(KEY[A]), [B]: entry(KEY[B]) });

let brokerProcess;
let output = "";

before(async () => {
  const ssl = (...args) => execFileSync("openssl", args, { cwd: TMP, stdio: "ignore" });
  ssl("ecparam", "-name", "prime256v1", "-genkey", "-noout", "-out", "ca.key");
  ssl("req", "-x509", "-new", "-key", "ca.key", "-days", "2", "-subj", "/CN=test ca", "-out", "ca.pem");
  ssl("ecparam", "-name", "prime256v1", "-genkey", "-noout", "-out", "server.key");
  ssl("req", "-new", "-key", "server.key", "-subj", "/CN=localhost", "-out", "server.csr");
  fs.writeFileSync(path.join(TMP, "ext"), "subjectAltName=DNS:localhost,IP:127.0.0.1\n");
  ssl("x509", "-req", "-in", "server.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial", "-days", "2", "-extfile", "ext", "-out", "server.pem");
  writeDevices(both());

  brokerProcess = spawn(process.execPath, ["broker.mjs"], {
    cwd: ROOT,
    env: {
      ...process.env, MQTT_PORT: String(PORT), MQTT_TLS_PORT: String(TLS_PORT), MQTT_BIND: "127.0.0.1",
      MQTT_TLS_CERT: path.join(TMP, "server.pem"), MQTT_TLS_KEY: path.join(TMP, "server.key"),
      MQTT_DEVICES_FILE: DEVICES, MQTT_ADMIN_USER: ADMIN.username, MQTT_ADMIN_PASSWORD: ADMIN.password,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const s of [brokerProcess.stdout, brokerProcess.stderr]) s.on("data", (d) => { output += d; });
  for (let i = 0; i < 50 && !output.includes("Placas por TLS"); i++) await sleep(100);
  assert.match(output, /Placas por TLS en el puerto 18884 \(2 con credencial\)/);
});

const clients = [];
after(() => {
  clients.forEach((c) => c.end(true));
  brokerProcess?.kill();
  fs.rmSync(TMP, { recursive: true, force: true });
});

function open(url, options) {
  return new Promise((resolve, reject) => {
    const c = mqtt.connect(url, { reconnectPeriod: 0, connectTimeout: 4000, ...options });
    clients.push(c);
    c.once("connect", () => { c.on("error", () => {}); resolve(c); });
    c.once("error", (err) => { c.end(true); reject(err); });
    c.once("close", () => reject(Object.assign(new Error("cerrado"), { code: "closed" })));
  });
}
const viaTls = (clientId, username, password, extra = {}) => open(`mqtts://localhost:${TLS_PORT}`, {
  clientId, username, password, ca: fs.readFileSync(path.join(TMP, "ca.pem")), ...extra });
const viaPlain = (clientId, options = {}) => open(`mqtt://127.0.0.1:${PORT}`, { clientId, ...options });
const device = (mac, key = KEY[mac], extra) => viaTls(`PPC-${mac}`, mac, key, extra);
const admin = (id) => viaPlain(id, ADMIN);
const rejected = (promise, code) => assert.rejects(promise, (err) => { assert.equal(err.code, code); return true; });

// granted 128 = suscripción rechazada (mqtt.js v5 lo reporta como error)
async function subscribeQos(client, topic) {
  try { return (await client.subscribeAsync(topic))[0].qos; } catch { return 128; }
}
async function delivered(listener, publisher, topic, payload = "x") {
  await listener.subscribeAsync(topic);
  const got = new Promise((resolve) => {
    const onMessage = (t) => { if (t === topic) { listener.off("message", onMessage); resolve(true); } };
    listener.on("message", onMessage);
    setTimeout(() => { listener.off("message", onMessage); resolve(false); }, 700);
  });
  publisher.publish(topic, payload, () => {});
  return got;
}
const closed = (client, ms) => Promise.race([
  new Promise((resolve) => client.once("close", () => resolve(true))), sleep(ms).then(() => false)]);

// ── Identidad de las placas ────────────────────────────────────────────────

test("una placa entra por TLS con su clave", async () => { (await device(A)).end(true); });

test("con la MAC conocida pero sin la clave no se puede suplantar una placa", async () => {
  await rejected(device(A, "0".repeat(64)), 4);
  await rejected(device(A, KEY[A].slice(0, -1)), 4);
  await rejected(device(A, KEY[A].toUpperCase()), 4);
  await rejected(device(A, ""), 4);
  await rejected(viaTls(`PPC-${A}`, A, undefined), 4);
  await rejected(viaTls(`PPC-${A}`, undefined, undefined), 5);
  await rejected(device(A, hashKey(KEY[A])), 4); // el hash guardado no sirve como clave
});

test("la clave de una placa no sirve para entrar como otra", async () => {
  await rejected(device(B, KEY[A]), 4);
  await rejected(viaTls(`PPC-${B}`, A, KEY[A]), 5);
  await rejected(viaTls(`PPC-${A}`, B, KEY[B]), 5);
});

test("una placa inexistente recibe la misma respuesta que una clave errada", async () => {
  await rejected(viaTls("PPC-FFFFFFFFFFFF", "FFFFFFFFFFFF", KEY[A]), 4);
});

test("identidades raras se rechazan", async () => {
  await rejected(viaTls(`ppc-${A.toLowerCase()}`, A.toLowerCase(), KEY[A]), 5);
  await rejected(viaTls(`PPC-${A}/x`, A, KEY[A]), 5);
  await rejected(viaTls("PPC-__proto__", "__proto__", "x"), 5);
  await rejected(viaTls("cualquiera", A, KEY[A]), 5);
});

test("un atacante no puede desconectar a una placa que está en línea", async () => {
  const real = await device(A);
  const cut = closed(real, 1500);
  await rejected(device(A, "1".repeat(64)), 4);
  await rejected(viaPlain(`PPC-${A}`, ADMIN), 5);
  assert.equal(await cut, false);
  assert.equal(real.connected, true);
  real.end(true);
});

// ── Puertas de entrada ─────────────────────────────────────────────────────

test("las placas no entran por el puerto sin cifrar, ni con su clave", async () => {
  await rejected(viaPlain(`PPC-${A}`, { username: A, password: KEY[A] }), 5);
  await rejected(viaPlain(`ppc-${A.toLowerCase()}`, ADMIN), 5);
  await rejected(viaPlain(`PPC-${A}`), 5);
});

test("la administración no entra por TLS (no sale a la red)", async () => {
  await rejected(viaTls("openremote", ADMIN.username, ADMIN.password), 5);
});

test("la administración pide su clave", async () => {
  await rejected(viaPlain("x"), 4);
  await rejected(viaPlain("x", { username: ADMIN.username, password: "mal" }), 4);
  await rejected(viaPlain("x", { username: "", password: "" }), 4);
  (await admin("admin-ok")).end(true);
});

test("el puerto sin cifrar escucha sólo en esta máquina", async () => {
  const ip = Object.values(os.networkInterfaces()).flat().find((i) => i.family === "IPv4" && !i.internal)?.address;
  if (!ip) return;
  const result = await new Promise((resolve) => {
    const s = net.connect(PORT, ip, () => resolve("conectó"));
    s.on("error", (err) => resolve(err.code));
  });
  assert.equal(result, "ECONNREFUSED");
});

test("TLS: no acepta versiones viejas y sí los fragmentos chicos del ESP8266", () => {
  const client = (...args) => spawnSync("openssl", ["s_client", "-connect", `localhost:${TLS_PORT}`, ...args], { input: "", encoding: "utf8", timeout: 8000 });
  assert.match(client("-tls1_2", "-maxfraglen", "1024", "-tlsextdebug").stdout, /max fragment length/i);
  assert.doesNotMatch(client("-tls1_1").stdout, /Cipher is (?!\(NONE\))/);
});

test("una placa no acepta un servidor firmado por otra autoridad", async () => {
  await assert.rejects(open(`mqtts://localhost:${TLS_PORT}`, { clientId: `PPC-${A}`, username: A, password: KEY[A] }));
});

// ── Permisos ───────────────────────────────────────────────────────────────

test("la placa publica sólo lo suyo", async () => {
  const a = await admin("admin-1");
  const d = await device(A);
  for (const action of ["presence", "info", "control_response", "link_code"]) {
    assert.equal(await delivered(a, d, `devices/${A}/${action}`), true, action);
  }
  d.end(true);
  for (const topic of [`devices/${A}/control`, `devices/${B}/info`, `devices/${A}/info/x`, "otra/cosa"]) {
    const probe = await device(A);
    assert.equal(await delivered(a, probe, topic), false, topic);
    probe.end(true);
  }
});

test("la placa recibe sus órdenes y no puede escuchar a otras", async () => {
  const a = await admin("admin-2");
  const d = await device(A);
  assert.equal(await delivered(d, a, `devices/${A}/control`, '{"state":true}'), true);
  for (const topic of [`devices/${B}/control`, `devices/${B}/info`, "devices/#", "devices/+/info", "#", "$SYS/#"]) {
    assert.equal(await subscribeQos(d, topic), 128, topic);
  }
  d.end(true);
  assert.equal(await subscribeQos(a, "devices/#"), 0);
});

test("al cortarse, queda retenido que la placa está desconectada", async () => {
  const will = { topic: `devices/${A}/presence`, payload: "offline", qos: 0, retain: true };
  const d = await device(A, KEY[A], { will });
  d.stream.destroy();
  await sleep(400);
  const a = await admin("admin-3");
  const got = new Promise((resolve) => a.once("message", (t, m, p) => resolve([m.toString(), p.retain])));
  await a.subscribeAsync(`devices/${A}/presence`);
  assert.deepEqual(await Promise.race([got, sleep(1500)]), ["offline", true]);
});

// ── Cambios en caliente ────────────────────────────────────────────────────

test("cambiar la clave desconecta a quien usaba la vieja", async () => {
  const other = await device(B);
  const d = await device(A);
  const cut = closed(d, 5000);
  const otherCut = closed(other, 4000);
  const fresh = crypto.randomBytes(32).toString("hex");
  writeDevices({ [A]: entry(fresh), [B]: entry(KEY[B]) });
  assert.equal(await cut, true);
  assert.equal(await otherCut, false, "las demás placas no se tocan");
  await rejected(device(A), 4);
  (await device(A, fresh)).end(true);
  other.end(true);
  writeDevices(both());
});

test("dar de baja una placa la desconecta y no la deja volver", async () => {
  await sleep(50);
  const d = await device(A);
  const cut = closed(d, 5000);
  writeDevices({ [A]: { ...entry(KEY[A]), disabled: true }, [B]: entry(KEY[B]) });
  assert.equal(await cut, true);
  await rejected(device(A), 4);
  writeDevices(both());
  (await device(A)).end(true);
});

test("un archivo roto no desconecta a las placas", async () => {
  const d = await device(B);
  const cut = closed(d, 3500);
  writeDevices('{"AABBCCDDEEFF": {"hash":');
  assert.equal(await cut, false);
  (await device(A)).end(true);
  d.end(true);
  writeDevices(both());
});

test("DeviceStore ignora entradas inválidas", () => {
  const file = path.join(TMP, "unit.json");
  fs.writeFileSync(file, JSON.stringify({ [A]: entry("k"), [B]: { hash: "corto" }, malo: entry("k"), FFFFFFFFFFFF: null, "000000000000": { hash: "0".repeat(64) } }));
  const store = new DeviceStore(file);
  assert.equal(store.verify(A, "k"), true);
  assert.equal(store.verify(A, "K"), false);
  for (const mac of [B, "malo", "FFFFFFFFFFFF", "EEEEEEEEEEEE", "__proto__", ""]) assert.equal(store.verify(mac, "k"), false, mac);
  assert.equal(new DeviceStore(path.join(TMP, "no-existe.json")).verify(A, "k"), false);
});
