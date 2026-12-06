#!/usr/bin/env python3
"""Da de alta una placa PPC en OpenRemote (PoC, opción A: puente MQTT).

Crea (o reutiliza) en el realm ppc:
  - un MQTT Agent conectado al broker Aedes de ppc-backend;
  - un ThingAsset por placa, con atributos vinculados a los tópicos
    devices/<MAC>/{info,presence,control}.

Uso:
  python3 provision_device.py AABBCCDDEEFF [--name "Carpa 1"] [--outputs 2] [--type board]
  python3 provision_device.py AABBCCDDEEFF --name "Carpa 1" --update-only   (no crea: sólo actualiza)

Lee credenciales de:
  infra/openremote/.env  -> OR_PPC_CLIENT_ID / OR_PPC_CLIENT_SECRET
                            (usuario de servicio del realm ppc)
  ppc-backend/.env       -> MQTT_ADMIN_USER / MQTT_ADMIN_PASSWORD
o, si está definida PPC_ENV, todo de ese archivo (infra/vps/admin.sh la usa
para trabajar contra el VPS).
Variables opcionales:
  OR_URL       (por defecto https://localhost)
  BROKER_HOST  (por defecto host.docker.internal: el broker corre en el host)
  BROKER_PORT  (por defecto 1883)

No imprime secretos.
"""
import argparse
import json
import os
import re
import ssl
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
REALM = "ppc"
AGENT_NAME = "Broker PPC"

# El proxy de OpenRemote tiene certificado autofirmado (en local, y en el VPS
# detrás de Cloudflare): no se verifica. Contra el VPS se llega por túnel SSH.
SSL_CTX = ssl.create_default_context()
SSL_CTX.check_hostname = False
SSL_CTX.verify_mode = ssl.CERT_NONE


def load_env(path):
    path = os.environ.get("PPC_ENV") or path
    env = {}
    for line in Path(path).read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        env[k.strip()] = v.strip().strip('"').strip("'")
    return env


class OpenRemote:
    def __init__(self, base, client_id, client_secret):
        self.base = base.rstrip("/")
        body = urllib.parse.urlencode({
            "grant_type": "client_credentials",
            "client_id": client_id,
            "client_secret": client_secret,
        }).encode()
        tok = self._raw("POST", f"{self.base}/auth/realms/{REALM}/protocol/openid-connect/token",
                        body, {"Content-Type": "application/x-www-form-urlencoded"})
        self.token = tok["access_token"]

    def _raw(self, method, url, body=None, headers=None):
        req = urllib.request.Request(url, data=body, method=method, headers=headers or {})
        try:
            with urllib.request.urlopen(req, context=SSL_CTX) as r:
                data = r.read()
                return json.loads(data) if data else None
        except urllib.error.HTTPError as e:
            sys.exit(f"{method} {url} -> {e.code}: {e.read().decode()[:500]}")

    def api(self, method, path, payload=None):
        body = json.dumps(payload).encode() if payload is not None else None
        return self._raw(method, f"{self.base}/api/{REALM}{path}", body, {
            "Authorization": f"Bearer {self.token}",
            "Content-Type": "application/json",
        })

    def with_required(self, asset_type, attributes):
        """Agrega (sin valor) los atributos obligatorios del tipo que falten:
        OpenRemote rechaza el asset si no están presentes."""
        info = self.api("GET", f"/model/assetInfo/{asset_type}")
        for d in info.get("attributeDescriptors", []):
            if not d.get("optional") and d["name"] not in attributes:
                attributes[d["name"]] = {"name": d["name"], "type": d["type"]}
        return attributes

    def find_asset(self, name, asset_type):
        res = self.api("POST", "/asset/query", {
            "realm": {"name": REALM},
            "names": [{"predicateType": "string", "match": "EXACT", "value": name}],
            "types": [asset_type],
        })
        return res[0] if res else None


def attr(name, type_, value=None, **meta):
    a = {"name": name, "type": type_, "meta": meta}
    if value is not None:
        a["value"] = value
    return a


def contains(text):
    """Predicado: el payload crudo contiene el texto (para separar mensajes)."""
    return {"predicateType": "string", "match": "CONTAINS", "value": text,
            "caseSensitive": True, "negate": False}


def jsonpath(path):
    return [{"type": "jsonPath", "path": path, "returnFirst": True, "returnLast": False}]


def ensure_agent(orc, mqtt_user, mqtt_pass, host, port):
    agent = orc.find_asset(AGENT_NAME, "MQTTAgent")
    if agent:
        print(f"Agente MQTT existente: {agent['id']}")
        return agent["id"]
    agent = orc.api("POST", "/asset", {
        "name": AGENT_NAME,
        "type": "MQTTAgent",
        "realm": REALM,
        "attributes": orc.with_required("MQTTAgent", {
            "host": attr("host", "hostOrIPAddress", host),
            "port": attr("port", "TCP_IPPortNumber", port),
            "clientId": attr("clientId", "text", "openremote-ppc"),
            "secureMode": attr("secureMode", "boolean", False),
            "resumeSession": attr("resumeSession", "boolean", False),
            "usernamePassword": attr("usernamePassword", "usernameAndPassword",
                                     {"username": mqtt_user, "password": mqtt_pass}),
            "notes": attr("notes", "text",
                          "Puente con el broker Aedes de ppc-backend (PoC opción A)."),
        }),
    })
    print(f"Agente MQTT creado: {agent['id']}")
    return agent["id"]


def device_attributes(agent_id, mac, outputs, device_type=None, irrigation=False):
    t_info = f"devices/{mac}/info"
    t_control = f"devices/{mac}/control"

    def link(**kw):
        return {"type": "MQTTAgentLink", "id": agent_id, **kw}

    # Los usuarios restringidos (clientes) sólo ven atributos con
    # accessRestrictedRead y sólo modifican los que tienen accessRestrictedWrite.
    # Historial: OpenRemote guarda un punto por cada valor recibido de todo
    # atributo vinculado a un agente, salvo que diga storeDataPoints: false.
    # Por eso se escribe siempre, también cuando no se quiere historial.
    def sensor(name, type_, path, match, label, units=None, history=True):
        meta = {
            "label": label,
            "readOnly": True,
            "accessRestrictedRead": True,
            "storeDataPoints": history,
            "agentLink": link(subscriptionTopic=t_info, messageMatchPredicate=contains(match),
                              valueFilters=jsonpath(path)),
        }
        if history:
            meta["ruleState"] = True
        if units:
            meta["units"] = units
        return attr(name, type_, **meta)

    attrs = {
        "temperature": sensor("temperature", "number", "$.temperature", '"temperature"',
                              "Temperatura", ["celsius"]),
        "humidity": sensor("humidity", "positiveNumber", "$.humidity", '"humidity"',
                           "Humedad", ["percentage"]),
        "vpd": sensor("vpd", "positiveNumber", "$.vpd", '"vpd"', "VPD", ["kilo", "pascal"]),
        "stage": sensor("stage", "text", "$.stage", '"stage"', "Etapa VPD"),
        "sensorOk": sensor("sensorOk", "boolean", "$.sensorOk", '"sensorOk"', "Sensor OK"),
        "rssi": sensor("rssi", "integer", "$.rssi", '"rssi"', "Señal Wi-Fi (dBm)"),
        "freeHeap": sensor("freeHeap", "positiveInteger", "$.freeHeap", '"freeHeap"',
                           "Memoria libre (bytes)"),
        "uptime": sensor("uptime", "positiveInteger", "$.uptime", '"uptime"',
                         "Tiempo encendido", ["second"], history=False),
        # Para distinguir desde acá una placa que se reinicia (fuente, programa)
        # de una que pierde el Wi-Fi. Las placas ESP8266 mandan sólo el motivo.
        "resetReason": sensor("resetReason", "text", "$.reset", '"reset"', "Motivo del último arranque"),
        "boots": sensor("boots", "positiveInteger", "$.boots", '"boots"',
                        "Arranques desde que se enchufó"),
        "wifiDrops": sensor("wifiDrops", "positiveInteger", "$.drops", '"drops"',
                            "Caídas de Wi-Fi desde el arranque"),
        # Versión del firmware (la publica la placa junto con su diagnóstico)
        "firmwareVersion": sensor("firmwareVersion", "text", "$.fw", '"fw"', "Versión de firmware",
                                  history=False),
        # Identidad de la placa, para el portal (elige paneles según el tipo)
        "deviceId": attr("deviceId", "text", mac, label="ID de la placa",
                         readOnly=True, accessRestrictedRead=True),
        "deviceType": attr("deviceType", "text", device_type, label="Tipo de placa", readOnly=True,
                           accessRestrictedRead=True, storeDataPoints=False,
                           agentLink=link(subscriptionTopic=f"devices/{mac}/presence",
                                          valueFilters=jsonpath("$.device_type"))),
        # Código de vinculación vigente y el anterior (la placa los rota cada
        # 5 min y los publica retenidos). Sin accessRestrictedRead: un cliente
        # no los ve; los usa el portal (con su usuario de servicio) al vincular.
        "linkCode": attr("linkCode", "text", label="Código de vinculación", readOnly=True,
                         storeDataPoints=False,
                         agentLink=link(subscriptionTopic=f"devices/{mac}/link_code",
                                        valueFilters=jsonpath("$.code"))),
        "linkCodePrevious": attr("linkCodePrevious", "text", label="Código de vinculación anterior",
                                 readOnly=True, storeDataPoints=False,
                                 agentLink=link(subscriptionTopic=f"devices/{mac}/link_code",
                                                valueFilters=jsonpath("$.previous"))),
        "online": attr("online", "boolean", label="En línea", readOnly=True,
                       accessRestrictedRead=True, storeDataPoints=True, ruleState=True,
                       agentLink=link(subscriptionTopic=f"devices/{mac}/presence",
                                      valueFilters=jsonpath("$.status"),
                                      # OpenRemote busca la clave en mayúsculas
                                      valueConverter={"ONLINE": True, "OFFLINE": False})),
    }
    if device_type == "full":
        # Placa con DHT22 y sonda DS18B20: la sonda publica con otros nombres
        # para no pisar la temperatura del DHT (ver TempMqttAdapter)
        attrs["probeTemperature"] = sensor("probeTemperature", "number", "$.probeTemperature",
                                           '"probeTemperature"', "Temperatura de la sonda", ["celsius"])
        attrs["probeOk"] = sensor("probeOk", "boolean", "$.probeOk", '"probeOk"', "Sonda OK")
    for i in range(outputs):
        # Lectura: estado reportado por la placa en info; la placa lo publica
        # al instante después de cada comando, así que se ve el estado real.
        # Escritura: publica el comando en control (%VALUE% es el marcador de
        # OpenRemote, queda true/false sin comillas). Sin updateOnWrite: con
        # él, OpenRemote aplica el filtro JSONPath al valor escrito y falla.
        attrs[f"output{i}"] = attr(
            f"output{i}", "boolean", label=f"Salida {i}", storeDataPoints=True, ruleState=True,
            accessRestrictedRead=True, accessRestrictedWrite=True,
            agentLink=link(
                subscriptionTopic=t_info,
                messageMatchPredicate=contains('"digitalOutputs"'),
                valueFilters=jsonpath(f"$.digitalOutputs[{i}].state"),
                publishTopic=f"devices/{mac}/control",
                writeValue=json.dumps({"type": "digital_output", "output_id": i,
                                       "state": "__VALUE__"}).replace('"__VALUE__"', "%VALUE%"),
            ))
    if irrigation:
        attrs.update(irrigation_attributes(link, sensor, t_info, t_control, channel=0))
    return attrs


def irrigation_attributes(link, sensor, t_info, t_control, channel):
    """Riego por pulsos en un canal (docs/riego/spec-1.4.md y spec-1.5.md). La
    placa publica su estado en info, dentro de "irrigation", y recibe las
    órdenes en control. El portal reconoce una placa con riego por el atributo
    irrigation<N>Seconds.

    El historial sale de un solo atributo, irrigation<N>Event: la placa (1.5 o
    posterior) publica un mensaje {"irrigationEvent": {...}} por cada vez que
    se abre la válvula. Los demás no guardan historial: repetirían el mismo
    valor una vez por minuto."""
    p = f"irrigation{channel}"
    n = channel + 1

    def command(kind, field):
        # %VALUE% es el marcador de OpenRemote: queda el número sin comillas
        return json.dumps({"type": kind, "channel": channel, field: "__VALUE__"}).replace('"__VALUE__"', "%VALUE%")

    def state(path):
        return dict(subscriptionTopic=t_info, messageMatchPredicate=contains('"irrigation"'),
                    valueFilters=jsonpath(f"$.irrigation.{path}"))

    def writable(name, type_, label, read=None, **cmd):
        return attr(name, type_, label=label, accessRestrictedRead=True, accessRestrictedWrite=True,
                    storeDataPoints=False,
                    agentLink=link(publishTopic=t_control, writeValue=command(**cmd), **(read or {})))

    return {
        # Leer: segundos del pulso en curso (0 = no está regando).
        # Escribir: arranca un pulso de esos segundos; 0 lo corta.
        f"{p}Seconds": writable(f"{p}Seconds", "positiveInteger", f"Riego canal {n}: pulso (s)",
                                read=state("total"), kind="irrigation", field="seconds"),
        # Sólo escribir: arranca un pulso de esos mL por gotero
        f"{p}Ml": writable(f"{p}Ml", "positiveNumber", f"Riego canal {n}: regar (mL por gotero)",
                           kind="irrigation", field="ml"),
        f"{p}Remaining": sensor(f"{p}Remaining", "positiveInteger", "$.irrigation.remaining", '"irrigation"',
                                f"Riego canal {n}: faltan (s)", ["second"], history=False),
        f"{p}Lph": writable(f"{p}Lph", "positiveNumber", f"Riego canal {n}: caudal del gotero (L/h)",
                            read=state("lph"), kind="irrigation_config", field="lph"),
        f"{p}Drippers": writable(f"{p}Drippers", "positiveInteger", f"Riego canal {n}: goteros",
                                 read=state("drippers"), kind="irrigation_config", field="drippers"),
        # Último riego: lo pedido, lo que regó de verdad, cómo terminó
        # (ok, stopped, interrupted, guard, restart) y cuándo empezó (época Unix)
        f"{p}LastPlanned": sensor(f"{p}LastPlanned", "positiveInteger", "$.irrigation.last.planned",
                                  '"irrigation"', f"Riego canal {n}: último pulso pedido (s)", ["second"],
                                  history=False),
        f"{p}LastElapsed": sensor(f"{p}LastElapsed", "positiveInteger", "$.irrigation.last.elapsed",
                                  '"irrigation"', f"Riego canal {n}: último pulso regado (s)", ["second"],
                                  history=False),
        f"{p}LastResult": sensor(f"{p}LastResult", "text", "$.irrigation.last.result", '"irrigation"',
                                 f"Riego canal {n}: cómo terminó el último pulso", history=False),
        f"{p}LastAt": sensor(f"{p}LastAt", "positiveInteger", "$.irrigation.last.at", '"irrigation"',
                             f"Riego canal {n}: inicio del último pulso (época Unix)", history=False),
        # Desde la 1.5: quién lo pidió (manual, schedule) y cómo (pulse = pulso
        # con corte; direct = la salida encendida sin tiempo de corte)
        f"{p}LastSource": sensor(f"{p}LastSource", "text", "$.irrigation.last.source", '"irrigation"',
                                 f"Riego canal {n}: origen del último riego", history=False),
        f"{p}LastMode": sensor(f"{p}LastMode", "text", "$.irrigation.last.mode", '"irrigation"',
                               f"Riego canal {n}: modo del último riego", history=False),
        # Registro de riegos: un punto del historial por cada apertura de la
        # válvula. El objeto trae seq, at (época Unix, hora de la placa), mode,
        # source, planned, elapsed, ml, lph, drippers y result. La placa repite
        # cada evento una vez: quien lo lee descarta los repetidos por seq.
        f"{p}Event": sensor(f"{p}Event", "JSONObject", "$.irrigationEvent", '"irrigationEvent"',
                            f"Riego canal {n}: registro de riegos"),
    }


VPD_HIGH = 1.6   # mismo umbral que VpdStage::DangerHigh en el firmware
VPD_RESET = 1.5  # histéresis: se apaga recién por debajo de este valor


def vpd_ruleset(asset_id, name):
    """Reglas When-Then (JSON) de la PoC para una placa:
    - VPD > 1.6 kPa: alarma de severidad alta y prende la salida 1
      (humidificador; en el NodeMCU de prueba es el LED rojo).
    - VPD < 1.5 kPa: apaga la salida 1.
    Cada regla se dispara una vez y se rearma cuando su condición deja de
    cumplirse (comportamiento por defecto de OpenRemote)."""
    target = {"assets": {"ids": [asset_id]}}

    def when_vpd(operator, value):
        return {"operator": "OR", "groups": [{"operator": "AND", "items": [{"assets": {
            "types": ["ThingAsset"],
            "ids": [asset_id],
            "attributes": {"items": [{
                "name": {"predicateType": "string", "match": "EXACT", "value": "vpd"},
                "value": {"predicateType": "number", "operator": operator, "value": value},
            }]},
        }}]}]}

    return {"rules": [
        {
            "name": "VPD alto",
            "description": f"VPD > {VPD_HIGH} kPa: alarma y humidificador encendido",
            "when": when_vpd("GREATER_THAN", VPD_HIGH),
            "then": [
                {"action": "alarm", "target": target, "alarm": {
                    "title": f"VPD alto en {name}",
                    "content": f"El VPD superó {VPD_HIGH} kPa (zona de peligro). "
                               "Se encendió el humidificador (salida 1).",
                    "severity": "HIGH",
                }},
                {"action": "write-attribute", "target": target,
                 "attributeName": "output1", "value": True},
            ],
        },
        {
            "name": "VPD normalizado",
            "description": f"VPD < {VPD_RESET} kPa: humidificador apagado",
            "when": when_vpd("LESS_THAN", VPD_RESET),
            "then": [
                {"action": "write-attribute", "target": target,
                 "attributeName": "output1", "value": False},
            ],
        },
    ]}


def ensure_rules(orc, asset_id, name):
    ruleset_name = f"VPD {name}"
    body = {
        "type": "realm", "realm": REALM, "name": ruleset_name, "lang": "JSON",
        "enabled": True, "rules": json.dumps(vpd_ruleset(asset_id, name)),
    }
    existing = [r for r in orc.api("GET", f"/rules/realm/for/{REALM}") or []
                if r.get("name") == ruleset_name]
    if existing:
        rs = orc.api("GET", f"/rules/realm/{existing[0]['id']}")
        if json.loads(rs.get("rules") or "{}") == json.loads(body["rules"]) and rs.get("enabled"):
            # Re-desplegar reinicia el estado de las reglas (podrían volver a
            # dispararse), así que sólo se toca si cambió algo
            print(f"Reglas sin cambios: {ruleset_name} ({rs['id']})")
            return
        rs.update({k: body[k] for k in ("rules", "enabled", "lang")})
        orc.api("PUT", f"/rules/realm/{rs['id']}", rs)
        print(f"Reglas actualizadas: {ruleset_name} ({rs['id']})")
    else:
        rid = orc.api("POST", "/rules/realm", body)
        print(f"Reglas creadas: {ruleset_name} ({rid})")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("mac", help="MAC de la placa sin separadores, p. ej. AABBCCDDEEFF")
    ap.add_argument("--name", help="nombre del asset (por defecto PPC <MAC>)")
    ap.add_argument("--outputs", type=int, default=2, help="cantidad de salidas digitales")
    ap.add_argument("--vpd-rules", action="store_true",
                    help="crear la regla de la PoC: con VPD alto prende la salida 1 (humidificador). "
                         "Nunca en placas de riego: ahí la salida 1 es una electroválvula")
    ap.add_argument("--irrigation", action="store_true",
                    help="la placa riega por pulsos en el canal 1 (firmware 1.4 o posterior): "
                         "agrega los atributos irrigation0*")
    ap.add_argument("--update-only", action="store_true",
                    help="actualizar una placa que ya existe; si no hay ninguna con ese nombre, "
                         "no la crea (evita duplicarla por un nombre mal escrito)")
    ap.add_argument("--type", dest="device_type",
                    help="tipo de placa (board, full, timer, thm...). Si no se indica, se toma "
                         "del próximo mensaje de presencia de la placa")
    args = ap.parse_args()

    mac = args.mac.replace(":", "").upper()
    if not re.fullmatch(r"[0-9A-F]{12}", mac):
        sys.exit("MAC inválida: tienen que ser 12 dígitos hexadecimales")

    or_env = load_env(REPO / "infra/openremote/.env")
    be_env = load_env(REPO / "ppc-backend/.env")
    orc = OpenRemote(os.environ.get("OR_URL", "https://localhost"),
                     or_env["OR_PPC_CLIENT_ID"], or_env["OR_PPC_CLIENT_SECRET"])

    agent_id = ensure_agent(orc, be_env["MQTT_ADMIN_USER"], be_env["MQTT_ADMIN_PASSWORD"],
                            os.environ.get("BROKER_HOST") or be_env.get("BROKER_HOST", "host.docker.internal"),
                            int(os.environ.get("BROKER_PORT") or be_env.get("BROKER_PORT", "1883")))

    name = args.name or f"PPC {mac}"
    attributes = device_attributes(agent_id, mac, args.outputs, args.device_type, args.irrigation)
    attributes["notes"] = attr("notes", "text", f"Placa PPC, MAC {mac}")
    existing = orc.find_asset(name, "ThingAsset")
    if existing:
        # Conservar el último valor recibido: sólo se actualizan tipo y meta
        for key, new in attributes.items():
            old = existing["attributes"].get(key, {})
            if "value" not in new and "value" in old:
                new["value"] = old["value"]
                if "timestamp" in old:
                    new["timestamp"] = old["timestamp"]
        existing["attributes"].update(attributes)
        orc.api("PUT", f"/asset/{existing['id']}", existing)
        asset_id = existing["id"]
        print(f"Asset actualizado: {name} ({asset_id})")
    elif args.update_only:
        sys.exit(f"No hay ninguna placa llamada «{name}»: no se creó nada (--update-only)")
    else:
        asset = orc.api("POST", "/asset", {
            "name": name, "type": "ThingAsset", "realm": REALM,
            "attributes": orc.with_required("ThingAsset", attributes),
        })
        asset_id = asset["id"]
        print(f"Asset creado: {name} ({asset_id})")

    if args.vpd_rules and args.outputs >= 2:
        ensure_rules(orc, asset_id, name)


if __name__ == "__main__":
    main()
