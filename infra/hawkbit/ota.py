#!/usr/bin/env python3
"""Actualización remota (OTA) del firmware con hawkBit.

  ota.py init [--polling 00:15:00]  configura hawkBit (cada cuánto consultan las placas)
  ota.py trust                      genera lib/ppc-base/src/ota/ota_trust.h (claves públicas)
  ota.py release ENV                compila, firma, verifica y publica la versión actual
  ota.py enroll MAC [--port TTY]    da de alta la placa y, con --port, le graba su credencial por USB
  ota.py assign MAC ENV VERSION     le asigna una versión a UNA placa
  ota.py status [MAC]               estado de las placas y de sus actualizaciones

Para varias placas a la vez usar un "rollout" en la consola (http://127.0.0.1:8088),
filtrando por el atributo fw_env y empezando por un grupo chico.

Claves privadas: ~/.ppc-ota-keys (o PPC_OTA_KEYS). Las crea setup.sh.
"""
import argparse
import base64
import hashlib
import json
import os
import re
import secrets
import struct
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
KEYS = Path(os.environ.get("PPC_OTA_KEYS", Path.home() / ".ppc-ota-keys"))
MGMT = os.environ.get("HAWKBIT_MGMT", "http://127.0.0.1:8090/rest/v1")
MARKER = re.compile(rb"PPCFW\|([a-z0-9-]{1,23})\|([0-9.]{1,15})\|")
SIG_LEN = 64  # ECDSA P-256 en crudo (r||s)


def die(msg):
    sys.exit(f"ERROR: {msg}")


# ── Firma ────────────────────────────────────────────────────────────────────

def der_to_raw(der):
    """Firma ECDSA DER (la de openssl) -> r||s de 32+32 bytes (la de BearSSL)."""
    if len(der) < 8 or der[0] != 0x30 or der[1] != len(der) - 2:
        die("firma DER inesperada")
    out, i = b"", 2
    for _ in range(2):
        if der[i] != 0x02:
            die("firma DER inesperada")
        n = der[i + 1]
        out += int.from_bytes(der[i + 2:i + 2 + n], "big").to_bytes(32, "big")
        i += 2 + n
    return out


def raw_to_der(raw):
    def integer(b):
        b = b.lstrip(b"\0") or b"\0"
        if b[0] & 0x80:
            b = b"\0" + b
        return b"\x02" + bytes([len(b)]) + b
    body = integer(raw[:32]) + integer(raw[32:])
    return b"\x30" + bytes([len(body)]) + body


def sign(firmware, key):
    der = subprocess.run(["openssl", "dgst", "-sha256", "-sign", str(key)],
                         input=firmware, capture_output=True, check=True).stdout
    return firmware + der_to_raw(der) + struct.pack("<L", SIG_LEN)


def verify(signed, pub):
    if len(signed) < SIG_LEN + 4 or struct.unpack("<L", signed[-4:])[0] != SIG_LEN:
        return False
    firmware, raw = signed[:-(SIG_LEN + 4)], signed[-(SIG_LEN + 4):-4]
    sig = KEYS / f".sig-{os.getpid()}"
    try:
        sig.write_bytes(raw_to_der(raw))
        return subprocess.run(["openssl", "dgst", "-sha256", "-verify", str(pub), "-signature", str(sig)],
                              input=firmware, capture_output=True).returncode == 0
    finally:
        sig.unlink(missing_ok=True)


def identity(firmware):
    found = set(MARKER.findall(firmware))
    if len(found) != 1:
        die(f"el binario tiene {len(found)} identidades PPC, tiene que tener exactamente una")
    env, version = found.pop()
    return env.decode(), version.decode()


# ── API de gestión de hawkBit (sólo local) ───────────────────────────────────

def load_env():
    path = HERE / ".env"
    if not path.exists():
        die("falta infra/hawkbit/.env: ejecutá ./setup.sh")
    return dict(l.split("=", 1) for l in path.read_text().splitlines() if "=" in l and not l.startswith("#"))


def api(method, path, body=None, raw=None, ctype="application/json", ok404=False):
    cred = base64.b64encode(f"admin:{load_env()['HAWKBIT_ADMIN_PASSWORD']}".encode()).decode()
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    req = urllib.request.Request(MGMT + path, data=data, method=method,
                                 headers={"Authorization": f"Basic {cred}", "Content-Type": ctype})
    try:
        with urllib.request.urlopen(req) as r:
            text = r.read()
            return json.loads(text) if text else None
    except urllib.error.HTTPError as e:
        if e.code == 404 and ok404:
            return None
        die(f"hawkBit {method} {path}: {e.code} {e.read().decode()[:400]}")
    except urllib.error.URLError as e:
        die(f"no se pudo conectar con hawkBit en {MGMT}: {e.reason}")


def q(text):
    return urllib.request.quote(text, safe="")


def find(kind, name, version):
    res = api("GET", f"/{kind}?q={q(f'name=={name};version=={version}')}")
    return res["content"][0] if res["content"] else None


def normalize_mac(mac):
    mac = mac.replace(":", "").replace("-", "").upper()
    if not re.fullmatch(r"[0-9A-F]{12}", mac):
        die("MAC inválida: tienen que ser 12 dígitos hexadecimales")
    return mac


# ── Comandos ─────────────────────────────────────────────────────────────────

def cmd_init(args):
    if not re.fullmatch(r"\d\d:[0-5]\d:[0-5]\d", args.polling):
        die("el intervalo tiene que ser HH:MM:SS")
    for key, value in {"pollingTime": args.polling,
                       "authentication.targettoken.enabled": True,
                       # Sin credencial común a todas las placas: cada una la suya
                       "authentication.gatewaytoken.enabled": False}.items():
        api("PUT", f"/system/configs/{key}", {"value": value})
    print(f"hawkBit configurado: consulta cada {args.polling}, credencial por placa")


def cmd_trust(_):
    def c_string(name, path):
        return f"static const char {name}[] PROGMEM = R\"PEM(\n{path.read_text().strip()}\n)PEM\";\n"

    def point(name, path):
        der = subprocess.run(["openssl", "ec", "-pubin", "-in", str(path), "-outform", "DER"],
                             capture_output=True, check=True).stdout
        q = der[-65:]
        if len(der) != 91 or q[0] != 4:
            die(f"{path} no es una clave pública P-256 sin comprimir")
        rows = ["    " + ", ".join(f"0x{b:02x}" for b in q[i:i + 13]) for i in range(0, 65, 13)]
        return f"static const uint8_t {name}[65] PROGMEM = {{\n" + ",\n".join(rows) + "};\n"
    out = REPO / "lib/ppc-base/src/ota/ota_trust.h"
    out.write_text(
        "#ifndef PPC_OTA_TRUST_H\n#define PPC_OTA_TRUST_H\n\n"
        "// GENERADO por infra/hawkbit/ota.py trust. No editar a mano.\n"
        "// Sólo material público. Las privadas están en ~/.ppc-ota-keys, fuera del repo.\n"
        "#include <pgmspace.h>\n\n"
        "// Firma del firmware: punto público P-256. Se acepta cualquiera de las dos\n"
        + point("OTA_SIGN_PRIMARY", KEYS / "sign-primary.pub")
        + point("OTA_SIGN_BACKUP", KEYS / "sign-backup.pub")
        + "\n// Autoridad que firma el certificado del servidor OTA\n"
        + c_string("OTA_CA_PEM", KEYS / "ca.pem")
        + "\n#endif\n")
    print(f"generado {out.relative_to(REPO)}")


def cmd_release(args):
    pio = Path.home() / ".platformio/penv/bin/pio"
    # Carpeta propia: el IDE compila y limpia .pio/build por su cuenta
    build = REPO / ".pio/ota-build"
    run = subprocess.run([str(pio), "run", "-e", args.env], cwd=REPO, capture_output=True, text=True,
                         env={**os.environ, "PLATFORMIO_BUILD_DIR": str(build)})
    if run.returncode:
        die("no compila:\n" + run.stdout[-1500:] + run.stderr[-500:])
    firmware = (build / args.env / "firmware.bin").read_bytes()
    env, version = identity(firmware)
    if env != args.env:
        die(f"el binario dice ser {env}, no {args.env}")
    if find("softwaremodules", env, version):
        die(f"{env} {version} ya está publicada. Subí la versión (archivo VERSION): una publicada no se pisa.")

    signed = sign(firmware, KEYS / "sign-primary.key")
    if not verify(signed, KEYS / "sign-primary.pub") or identity(signed) != (env, version):
        die("la firma recién hecha no verifica")
    digest = hashlib.sha256(signed).hexdigest()

    module = api("POST", "/softwaremodules", [{"name": env, "version": version, "type": "os"}])[0]
    boundary, filename = secrets.token_hex(16), f"{env}-{version}.bin"
    body = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{filename}\"\r\n"
            f"Content-Type: application/octet-stream\r\n\r\n").encode() + signed + f"\r\n--{boundary}--\r\n".encode()
    art = api("POST", f"/softwaremodules/{module['id']}/artifacts?sha256sum={digest}", raw=body,
              ctype=f"multipart/form-data; boundary={boundary}")
    if art["hashes"]["sha256"] != digest:
        die("hawkBit guardó otro contenido")
    ds = api("POST", "/distributionsets",
             [{"name": env, "version": version, "type": "os", "modules": [{"id": module["id"]}]}])[0]
    print(f"publicada {env} {version}: {len(signed)} bytes, sha256 {digest[:16]}…, conjunto #{ds['id']}")


def cmd_enroll(args):
    mac = normalize_mac(args.mac)
    target = api("GET", f"/targets/{mac}", ok404=True)
    if not target:
        target = api("POST", "/targets", [{"controllerId": mac, "name": args.name or f"PPC {mac}",
                                           "securityToken": secrets.token_hex(16)}])[0]
        print(f"placa {mac} dada de alta en hawkBit")
    else:
        print(f"placa {mac} ya estaba dada de alta")
    if args.port:
        token = api("GET", f"/targets/{mac}")["securityToken"]
        provision(args.port, args.url, token)


def provision(port, url, token):
    """Graba en la placa, por USB, la dirección del servidor OTA y su credencial."""
    try:
        import serial
    except ImportError:
        os.execv(str(Path.home() / ".platformio/penv/bin/python"),
                 ["python", *sys.argv])  # el Python de PlatformIO trae pyserial
    s = serial.Serial()
    s.port, s.baudrate, s.timeout = port, 115200, 0.2
    s.dtr = s.rts = False
    s.open()
    # Abrir el puerto reinicia la placa y al arrancar puede estar ocupada varios
    # segundos (Wi-Fi): se insiste hasta que confirme
    line = b"\nppc-provision " + json.dumps({"url": url, "token": token}, separators=(",", ":")).encode() + b"\n"
    seen, start, last = b"", time.time(), 0.0
    while time.time() - start < 60:
        if time.time() - start > 4 and time.time() - last > 3:
            s.write(line)
            last = time.time()
        seen = (seen + s.read(512))[-4096:]
        if b"ppc-provision ok" in seen:
            print(f"credencial grabada en la placa ({time.time() - start:.0f} s)")
            return
        if b"ppc-provision error" in seen:
            die("la placa rechazó la credencial")
    die("la placa no respondió en 60 s. ¿Tiene el firmware con OTA?")


def cmd_assign(args):
    mac = normalize_mac(args.mac)
    ds = find("distributionsets", args.env, args.version) or die(f"no está publicada {args.env} {args.version}")
    res = api("POST", f"/targets/{mac}/assignedDS", {"id": ds["id"], "type": "forced"})
    print(f"{args.env} {args.version} asignada a {mac} (asignadas: {res['assigned']}, ya tenía: {res['alreadyAssigned']})")


def cmd_status(args):
    targets = [api("GET", f"/targets/{normalize_mac(args.mac)}")] if args.mac else \
        api("GET", "/targets?limit=500")["content"]
    for t in targets:
        mac = t["controllerId"]
        attrs = api("GET", f"/targets/{mac}/attributes", ok404=True) or {}
        poll = t.get("pollStatus", {}).get("lastRequestAt")
        last = time.strftime("%d/%m %H:%M:%S", time.localtime(poll / 1000)) if poll else "nunca"
        print(f"{mac}  {t['name']:<28} {t['updateStatus']:<11} {attrs.get('fw_env','?')} {attrs.get('fw_version','?')}  última consulta: {last}")
        for a in api("GET", f"/targets/{mac}/actions?limit=3&sort=id:DESC")["content"]:
            det = api("GET", f"/targets/{mac}/actions/{a['id']}/status?limit=6&sort=id:DESC")["content"]
            print(f"    acción #{a['id']}: {a['status']} / {a.get('detailStatus')}")
            for st in reversed(det):
                print(f"        {time.strftime('%H:%M:%S', time.localtime(st['reportedAt']/1000))} {st['type']:<10} {' '.join(st.get('messages', []))[:150]}")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("init"); p.add_argument("--polling", default="00:15:00"); p.set_defaults(func=cmd_init)
    sub.add_parser("trust").set_defaults(func=cmd_trust)
    p = sub.add_parser("release"); p.add_argument("env"); p.set_defaults(func=cmd_release)
    p = sub.add_parser("enroll"); p.add_argument("mac"); p.add_argument("--name"); p.add_argument("--port")
    p.add_argument("--url", default=os.environ.get("OTA_URL", "https://ota.cc-lab.space:8443"))
    p.set_defaults(func=cmd_enroll)
    p = sub.add_parser("assign"); p.add_argument("mac"); p.add_argument("env"); p.add_argument("version")
    p.set_defaults(func=cmd_assign)
    p = sub.add_parser("status"); p.add_argument("mac", nargs="?"); p.set_defaults(func=cmd_status)
    args = ap.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
