#!/usr/bin/env python3
"""Alta de placas en fábrica y manejo de sus credenciales.

  board.py register --port TTY --type board [--name "Carpa 1"] [--outputs 8] [--irrigation]
        placa nueva (ya grabada con el firmware): le crea su credencial MQTT,
        la da de alta en hawkBit y en OpenRemote, se la graba por USB y espera
        a verla en línea. Se puede repetir: genera una credencial nueva.
  board.py disable MAC     la desconecta y no la deja volver (robada, baja)
  board.py enable MAC      deshace lo anterior
  board.py list            placas con credencial

Direcciones de los servidores: infra/factory/.env (ver .env.example).
Contra el VPS: infra/vps/admin.sh infra/factory/board.py register ...
La clave de cada placa existe sólo en la placa; acá queda su hash.
"""
import argparse
import datetime
import hashlib
import json
import os
import re
import secrets
import shlex
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
DEVICES = Path(os.environ.get("MQTT_DEVICES_FILE", REPO / "ppc-backend/devices.json"))
# host:ruta de devices.json en otra máquina (el VPS, ver infra/vps/admin.sh)
DEVICES_SSH = os.environ.get("MQTT_DEVICES_SSH", "")
sys.path[:0] = [str(REPO / "infra/hawkbit"), str(REPO / "infra/openremote/poc")]


def die(msg):
    sys.exit(f"ERROR: {msg}")


def normalize_mac(mac):
    mac = re.sub(r"[:\-]", "", mac).upper()
    if not re.fullmatch(r"[0-9A-F]{12}", mac):
        die("MAC inválida: tienen que ser 12 dígitos hexadecimales")
    return mac


# ── Credenciales del broker ──────────────────────────────────────────────────

def ssh(script, stdin=None):
    host, path = DEVICES_SSH.split(":", 1)
    run = subprocess.run(["ssh", host, script.replace("FILE", shlex.quote(path))],
                         input=stdin, capture_output=True, text=True)
    if run.returncode:
        die(f"devices.json en {host}: {run.stderr.strip() or run.returncode}")
    return run.stdout


def load_devices():
    if DEVICES_SSH:
        # Si el archivo existe y no se puede leer, falla: nunca se pisa a ciegas
        text = ssh("if [ -e FILE ]; then cat FILE; fi")
        return json.loads(text) if text.strip() else {}
    return json.loads(DEVICES.read_text()) if DEVICES.exists() else {}


def save_devices(devices):
    text = json.dumps(devices, indent=2, sort_keys=True) + "\n"
    if DEVICES_SSH:
        ssh("umask 077 && cat > FILE.tmp && mv FILE.tmp FILE", text)
        return
    tmp = DEVICES.with_suffix(".json.tmp")
    with open(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as f:
        f.write(text)
    os.replace(tmp, DEVICES)  # el broker nunca ve un archivo a medias


def set_key(mac):
    key = secrets.token_hex(32)
    devices = load_devices()
    devices[mac] = {"hash": hashlib.sha256(key.encode()).hexdigest(),
                    "since": datetime.date.today().isoformat()}
    save_devices(devices)
    return key


# ── Placa por USB ────────────────────────────────────────────────────────────

class Board:
    def __init__(self, port):
        try:
            import serial
        except ImportError:  # el Python de PlatformIO trae pyserial
            os.execv(Path.home() / ".platformio/penv/bin/python", ["python", *sys.argv])
        self.serial = serial.Serial()
        self.serial.port, self.serial.baudrate, self.serial.timeout = port, 115200, 0.2
        self.serial.dtr = self.serial.rts = False
        try:
            self.serial.open()  # reinicia la placa
        except serial.SerialException as err:
            die(f"no se pudo abrir {port}: {err}")

    def command(self, line, answer, timeout=60):
        """Insiste hasta que la placa responda: al arrancar puede estar ocupada."""
        pattern = re.compile(rb"(?:^|\n)" + answer.encode() + rb" ?(\w*) ?([^\r\n]*)\r?\n")
        seen, start, last = b"", time.time(), 0.0
        while time.time() - start < timeout:
            if time.time() - start > 3 and time.time() - last > 3:
                self.serial.write(b"\n" + line.encode() + b"\n")
                last = time.time()
            seen = (seen + self.serial.read(512))[-8192:]
            match = pattern.search(seen)
            if match:
                return match.group(1).decode(), match.group(2).decode()
        die("la placa no respondió. ¿Tiene este firmware? ¿Es el puerto correcto?")

    def mac(self):
        return normalize_mac(self.command("ppc-id", "ppc-id")[0])

    def provision(self, config):
        status, detail = self.command("ppc-provision " + json.dumps(config, separators=(",", ":")), "ppc-provision")
        if status != "ok":
            die(f"la placa rechazó la configuración: {detail}")
        return detail


# ── Comandos ─────────────────────────────────────────────────────────────────

def servers():
    env = dict(os.environ)
    path = HERE / ".env"
    if path.exists():
        env = {**dict(l.split("=", 1) for l in path.read_text().splitlines() if "=" in l and not l.startswith("#")), **env}
    if not env.get("BOARD_MQTT") or not env.get("BOARD_OTA"):
        die("faltan BOARD_MQTT y BOARD_OTA (copiar infra/factory/.env.example a .env)")
    return env["BOARD_MQTT"].strip(), env["BOARD_OTA"].strip()


def cmd_register(args):
    import ota  # infra/hawkbit
    mqtt, ota_url = servers()

    board = Board(args.port)
    mac = board.mac()
    print(f"1/5 placa {mac} por USB")

    name = args.name or f"PPC {mac}"
    token = ota.enroll_target(mac, name)
    print("2/5 actualizaciones: dada de alta en hawkBit")

    provision = [sys.executable, str(REPO / "infra/openremote/poc/provision_device.py"), mac, "--name", name,
                 "--outputs", str(args.outputs), "--type", args.type]
    if args.irrigation:
        provision.append("--irrigation")
    run = subprocess.run(provision, capture_output=True, text=True)
    if run.returncode:
        die("OpenRemote: " + (run.stdout + run.stderr)[-500:])
    print("3/5 datos y control: dada de alta en OpenRemote")

    # La clave vieja deja de servir recién acá, con todo lo demás listo
    key = set_key(mac)
    if board.provision({"mqtt": mqtt, "key": key, "ota": ota_url, "token": token}) != mac:
        die("respondió otra placa")
    print("4/5 credencial propia grabada en la placa")

    if not wait_online(mac, name, args.wait):
        die(f"la placa quedó grabada pero no apareció en línea en {args.wait} s. ¿Tiene Wi-Fi configurado? "
            "Se puede configurar después; no hace falta repetir el alta.")
    print("5/5 en línea. Lista.")


def wait_online(mac, name, seconds):
    """La placa está en línea si OpenRemote recibió datos suyos después de empezar."""
    import provision_device as pd
    env = pd.load_env(REPO / "infra/openremote/.env")
    orc = pd.OpenRemote(os.environ.get("OR_URL", "https://localhost"), env["OR_PPC_CLIENT_ID"], env["OR_PPC_CLIENT_SECRET"])
    start = time.time()
    while time.time() - start < seconds:
        asset = orc.find_asset(name, "ThingAsset")
        seen = ((asset or {}).get("attributes", {}).get("uptime", {}).get("timestamp") or 0) / 1000
        if seen > start:
            return True
        time.sleep(2)
    return False


def cmd_switch(disabled):
    def run(args):
        mac = normalize_mac(args.mac)
        devices = load_devices()
        if mac not in devices:
            die(f"{mac} no tiene credencial")
        devices[mac].pop("disabled", None)
        if disabled:
            devices[mac]["disabled"] = True
        save_devices(devices)
        print(f"{mac}: {'dada de baja, se desconecta en segundos' if disabled else 'habilitada'}")
    return run


def cmd_list(_):
    for mac, d in sorted(load_devices().items()):
        print(mac, "desde", d.get("since", "?"), "(dada de baja)" if d.get("disabled") else "")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("register")
    p.add_argument("--port", required=True)
    p.add_argument("--type", required=True, choices=["base", "timer", "thm", "temp", "board", "full"])
    p.add_argument("--name")
    p.add_argument("--outputs", type=int, default=2)
    p.add_argument("--irrigation", action="store_true", help="placa de riego por pulsos (canal 1)")
    p.add_argument("--wait", type=int, default=120, help="segundos de espera hasta verla en línea")
    p.set_defaults(func=cmd_register)
    for cmd, off in (("disable", True), ("enable", False)):
        p = sub.add_parser(cmd)
        p.add_argument("mac")
        p.set_defaults(func=cmd_switch(off))
    sub.add_parser("list").set_defaults(func=cmd_list)
    args = ap.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
