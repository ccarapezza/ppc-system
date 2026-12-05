"""Dibujos vectoriales (SVG) de los módulos y componentes reales.

Cada función devuelve (svg, pines): el SVG en coordenadas locales y un dict
nombre -> (x, y, dirección de salida 'L'/'R'/'U'/'D'). Las láminas los ubican
con Lamina.poner(), que aplica traslación y rotación a los dos.
No están a escala: buscan parecerse a lo que uno tiene en la mano.
"""
from html import escape

FONT = "DejaVu Sans"
MONO = "DejaVu Sans Mono"
ORO = "#d4a93c"
PLATA = "url(#plata)"


def t(x, y, s, size=9, fill="#fff", anchor="middle", weight="normal", fam=FONT, rot=0, extra=""):
    r = f' transform="rotate({rot} {x} {y})"' if rot else ""
    return (f'<text x="{x}" y="{y}" font-family="{fam}" font-size="{size}" fill="{fill}" '
            f'text-anchor="{anchor}" font-weight="{weight}"{r}{extra}>{escape(str(s))}</text>')


def rect(x, y, w, h, fill, stroke="none", sw=1, rx=0, extra=""):
    return (f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}" fill="{fill}" '
            f'stroke="{stroke}" stroke-width="{sw}"{extra}/>')


def circ(x, y, r, fill, stroke="none", sw=1, extra=""):
    return f'<circle cx="{x}" cy="{y}" r="{r}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"{extra}/>'


def line(x1, y1, x2, y2, stroke, sw=1, extra=""):
    return f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="{stroke}" stroke-width="{sw}" stroke-linecap="round"{extra}/>'


def path(d, fill="none", stroke="none", sw=1, extra=""):
    return f'<path d="{d}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"{extra}/>'


def tornillo(x, y, r=8):
    return circ(x, y, r, PLATA, "#6b6b6b", 1) + line(x - r * .6, y - r * .6, x + r * .6, y + r * .6, "#555", 1.6)


def pin_oro(x, y, r=4.2):
    return circ(x, y, r, ORO, "#8a6a1a", 1)


DEFS = """
<linearGradient id="plata" x1="0" y1="0" x2="1" y2="1">
  <stop offset="0" stop-color="#f2f3f5"/><stop offset=".5" stop-color="#b9bcc2"/><stop offset="1" stop-color="#e3e5e8"/>
</linearGradient>
<linearGradient id="acero" x1="0" y1="0" x2="0" y2="1">
  <stop offset="0" stop-color="#eef0f2"/><stop offset=".45" stop-color="#a9adb3"/><stop offset="1" stop-color="#d7dadd"/>
</linearGradient>
<linearGradient id="vidrio" x1="0" y1="0" x2="0" y2="1">
  <stop offset="0" stop-color="#e8f4fb" stop-opacity=".9"/><stop offset=".5" stop-color="#b8d8ea" stop-opacity=".7"/><stop offset="1" stop-color="#e8f4fb" stop-opacity=".9"/>
</linearGradient>
<linearGradient id="negro" x1="0" y1="0" x2="0" y2="1">
  <stop offset="0" stop-color="#3a3a3a"/><stop offset="1" stop-color="#151515"/>
</linearGradient>
<linearGradient id="rele" x1="0" y1="0" x2="1" y2="1">
  <stop offset="0" stop-color="#4f9be8"/><stop offset="1" stop-color="#1f5fb0"/>
</linearGradient>
<linearGradient id="cilindro" x1="0" y1="0" x2="0" y2="1">
  <stop offset="0" stop-color="#5b7fbf"/><stop offset=".5" stop-color="#22417e"/><stop offset="1" stop-color="#162c57"/>
</linearGradient>
<pattern id="rayado" width="14" height="14" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
  <rect width="14" height="14" fill="#fbe3df"/><line x1="0" y1="0" x2="0" y2="14" stroke="#f3c4bb" stroke-width="5"/>
</pattern>
"""


# ── microcontroladores ───────────────────────────────────────────────────

def nodemcu():
    """NodeMCU v3 LoLin, antena arriba. 15 pines por lado, paso 18."""
    w, h = 200, 350
    izq = ["A0", "G", "VU", "S3", "S2", "S1", "SC", "S0", "SK", "G", "3V", "EN", "RST", "G", "VIN"]
    der = ["D0", "D1", "D2", "D3", "D4", "3V", "G", "D5", "D6", "D7", "D8", "RX", "TX", "G", "3V"]
    s = [rect(0, 0, w, h, "#1c1c1c", "#000", 1.5, 10)]
    for x, y in ((12, 12), (w - 12, 12), (12, h - 12), (w - 12, h - 12)):
        s.append(circ(x, y, 6, "#e8e8e8", "#9a9a9a", 1))
    # ESP-12: placa con antena y blindaje
    s.append(rect(42, 6, 116, 150, "#20303f", "#0d151d", 1, 3))
    s.append(path("M54 14 h92 v8 h-84 v8 h84 v8 h-84 v8 h84", stroke=ORO, sw=2.4))
    s.append(rect(50, 54, 100, 98, PLATA, "#8b8f95", 1, 2))
    s.append(t(100, 92, "ESP8266MOD", 10, "#3b3f45", weight="bold"))
    s.append(t(100, 108, "AI-THINKER", 7.5, "#555"))
    s.append(t(100, 124, "ISM 2.4GHz", 7, "#666"))
    # CH340G y regulador
    s.append(rect(78, 196, 44, 36, "#111", "#000", 1, 2))
    for i in range(6):
        s.append(line(82 + i * 7, 192, 82 + i * 7, 196, "#bbb", 1.5))
        s.append(line(82 + i * 7, 232, 82 + i * 7, 236, "#bbb", 1.5))
    s.append(t(100, 217, "CH340G", 7, "#cfcfcf"))
    s.append(rect(54, 252, 30, 18, "#111", "#000", 1, 1) + rect(58, 246, 22, 6, "#9a9a9a"))
    s.append(t(100, 180, "NodeMCU V3", 9.5, "#fff", weight="bold"))
    s.append(t(100, 291, "LoLin", 8.5, "#fff"))
    # botones y USB
    for x, nom in ((62, "RST"), (138, "FLASH")):
        s.append(rect(x - 11, 304, 22, 22, "#d9d9d9", "#888", 1, 2) + circ(x, 315, 6, "#333"))
        s.append(t(x, 336, nom, 6.5, "#fff"))
    s.append(rect(80, h - 22, 40, 30, PLATA, "#777", 1.2, 3))
    s.append(t(100, h + 22, "micro USB", 8, "#666"))
    # tiras de pines y serigrafía
    pines = {}
    for i, (a, b) in enumerate(zip(izq, der)):
        y = 62 + i * 18
        s.append(pin_oro(16, y) + pin_oro(w - 16, y))
        s.append(t(28, y + 3.2, a, 8, "#fff", "start", fam=MONO))
        s.append(t(w - 28, y + 3.2, b, 8, "#fff", "end", fam=MONO))
        pines[f"L{i + 1}"] = (16, y, "L")
        pines[f"R{i + 1}"] = (w - 16, y, "R")
    return "".join(s), pines


def supermini():
    """ESP32-C3 SuperMini, USB-C arriba. 8 pines por lado, paso 18."""
    w, h = 150, 200
    izq = ["5", "6", "7", "8", "9", "10", "20", "21"]
    der = ["5V", "G", "3.3", "4", "3", "2", "1", "0"]
    s = [rect(0, 0, w, h, "#1c1c1c", "#000", 1.5, 8)]
    s.append(rect(50, -12, 50, 26, PLATA, "#777", 1.2, 8))
    s.append(t(75, -18, "USB-C", 8, "#666"))
    for x, nom in ((38, "BOOT"), (112, "RST")):
        s.append(rect(x - 9, 22, 18, 14, "#e8e8e8", "#888", 1, 2) + circ(x, 29, 4, "#444"))
        s.append(t(x, 46, nom, 6, "#fff"))
    s.append(rect(52, 78, 46, 46, "#121212", "#000", 1, 2))
    s.append(t(75, 100, "ESP32", 8, "#d0d0d0", weight="bold"))
    s.append(t(75, 111, "-C3", 8, "#d0d0d0", weight="bold"))
    s.append(rect(58, 134, 18, 10, PLATA, "#777", .8, 1))
    s.append(rect(46, 160, 58, 24, "#f0efe9", "#999", 1, 2))
    s.append(t(75, 176, "antena", 7.5, "#555"))
    s.append(t(75, 66, "C3 SuperMini", 8, "#fff", weight="bold"))
    pines = {}
    for i, (a, b) in enumerate(zip(izq, der)):
        y = 40 + i * 18
        s.append(pin_oro(12, y) + pin_oro(w - 12, y))
        s.append(t(22, y + 3.2, a, 8, "#fff", "start", fam=MONO))
        s.append(t(w - 22, y + 3.2, b, 8, "#fff", "end", fam=MONO))
        pines[f"L{i + 1}"] = (12, y, "L")
        pines[f"R{i + 1}"] = (w - 12, y, "R")
    return "".join(s), pines


# ── 220 V ────────────────────────────────────────────────────────────────

def hlk(modelo, potencia, w=160, h=100, menos_arriba=False):
    s = [rect(0, 0, w, h, "url(#negro)", "#000", 1.5, 6)]
    s.append(t(w / 2, 24, "Hi-Link", 9, "#bdbdbd"))
    s.append(t(w / 2, 46, modelo, 15, "#fff", weight="bold"))
    s.append(t(w / 2, 64, "AC 100-240V", 8.5, "#e0e0e0"))
    s.append(t(w / 2, 78, potencia, 8.5, "#e0e0e0"))
    pines = {}
    for nom, x, y, d, lab, anchor in (("AC1", 0, 28, "L", "AC", "start"), ("AC2", 0, h - 28, "L", "AC", "start"),
                                      ("+", w, h - 28 if menos_arriba else 28, "R", "+Vo", "end"),
                                      ("-", w, 28 if menos_arriba else h - 28, "R", "-Vo", "end")):
        s.append(rect(x - 6 if d == "L" else x, y - 3, 6, 6, PLATA, "#777", .8))
        s.append(t(x + (6 if d == "L" else -6), y + 3, lab, 7.5, "#fff", anchor))
        pines[nom] = (x - 6 if d == "L" else x + 6, y, d)
    return "".join(s), pines


def bornera(n, color="#2c6fd1", nombres=None):
    """Bornera a tornillo vertical, paso 30. Cables por la izquierda, placa a la derecha."""
    w, h = 36, n * 30
    s = [rect(0, 0, w, h, color, "#173f7a", 1.5, 3)]
    pines = {}
    for i in range(n):
        y = 15 + i * 30
        s.append(tornillo(18, y))
        s.append(rect(-4, y - 5, 6, 10, "#555"))
        nom = nombres[i] if nombres else str(i + 1)
        pines[nom + "_ext"] = (-4, y, "L")
        pines[nom] = (w, y, "R")
    return "".join(s), pines


def fusible(valor="T1A"):
    w, h = 130, 36
    s = [rect(0, 4, w, h - 8, "#222", "#000", 1, 4)]
    s.append(rect(6, 0, 22, h, PLATA, "#888", 1, 3) + rect(w - 28, 0, 22, h, PLATA, "#888", 1, 3))
    s.append(rect(20, 10, 90, 16, "url(#vidrio)", "#7da3b8", 1, 3))
    s.append(rect(20, 10, 14, 16, PLATA, "#888", .8, 2) + rect(96, 10, 14, 16, PLATA, "#888", .8, 2))
    s.append(path("M34 18 q10 -6 20 0 t20 0 t22 0", stroke="#777", sw=1))
    s.append(t(65, h + 14, valor, 9, "#333", weight="bold"))
    return "".join(s), {"1": (-6, 18, "L"), "2": (w + 6, 18, "R")}


def varistor(largo=40, texto=("10D", "471K")):
    """Disco azul con patas arriba y abajo; origen en el centro."""
    s = [line(0, -largo, 0, -20, "#9aa0a6", 2.2), line(0, 20, 0, largo, "#9aa0a6", 2.2)]
    s.append(circ(0, 0, 22, "#1d5fbf", "#0f3a7a", 1.5))
    s.append(t(0, -2, texto[0], 8, "#fff", weight="bold") + t(0, 9, texto[1], 8, "#fff", weight="bold"))
    return "".join(s), {"1": (0, -largo, "U"), "2": (0, largo, "D")}


def cap_x2(largo=40):
    s = [line(0, -largo, 0, -16, "#9aa0a6", 2.2), line(0, 16, 0, largo, "#9aa0a6", 2.2)]
    s.append(rect(-30, -16, 60, 32, "#f2c230", "#a07d10", 1.5, 3))
    s.append(t(0, -3, "X2 104K", 8, "#5a4300", weight="bold") + t(0, 9, "275V~", 8, "#5a4300"))
    return "".join(s), {"1": (0, -largo, "U"), "2": (0, largo, "D")}


# ── pasivos (origen en el centro, patas a izquierda y derecha) ───────────

BANDAS = {"4k7": ("#f2c200", "#7b1fa2", "#d32f2f"), "100": ("#795548", "#111", "#795548"),
          "10k": ("#795548", "#111", "#ef6c00"), "1k": ("#795548", "#111", "#d32f2f")}


def resistencia(valor, largo=34):
    s = [line(-largo, 0, -20, 0, "#9aa0a6", 2), line(20, 0, largo, 0, "#9aa0a6", 2)]
    s.append(rect(-20, -7, 40, 14, "#e7cf9f", "#a88d5a", 1, 6))
    for i, c in enumerate(BANDAS[valor]):
        s.append(rect(-13 + i * 7, -7, 4, 14, c))
    s.append(rect(10, -7, 3, 14, "#c9a227"))
    return "".join(s), {"1": (-largo, 0, "L"), "2": (largo, 0, "R")}


def electrolitico(valor, largo=40):
    """Axial: + a la izquierda, franja del - a la derecha."""
    s = [line(-largo, 0, -26, 0, "#9aa0a6", 2), line(26, 0, largo, 0, "#9aa0a6", 2)]
    s.append(rect(-26, -14, 52, 28, "url(#cilindro)", "#0f2448", 1, 7))
    s.append(rect(12, -14, 10, 28, "#b7c6e4"))
    s.append(t(17, 4, "−", 11, "#22417e", weight="bold"))
    s.append(t(-6, 4, valor, 8, "#fff", weight="bold"))
    return "".join(s), {"+": (-largo, 0, "L"), "-": (largo, 0, "R")}


def ceramico(texto="104", largo=26):
    s = [line(-largo, 0, -10, 0, "#9aa0a6", 2), line(10, 0, largo, 0, "#9aa0a6", 2)]
    s.append(rect(-10, -9, 20, 18, "#e3a13a", "#9b6516", 1, 8))
    s.append(t(0, 3.5, texto, 7, "#4a2d00", weight="bold"))
    return "".join(s), {"1": (-largo, 0, "L"), "2": (largo, 0, "R")}


def led(color="#43c94f", largo=26):
    """Ánodo a la izquierda, cátodo a la derecha."""
    s = [line(-largo, 0, -9, 0, "#9aa0a6", 2), line(9, 0, largo, 0, "#9aa0a6", 2)]
    s.append(circ(0, 0, 11, color, "#1d6b26", 1.5) + circ(-3, -4, 3.5, "#fff", extra=' opacity=".6"'))
    s.append(line(9, -11, 9, 11, "#1d6b26", 2))
    return "".join(s), {"A": (-largo, 0, "L"), "K": (largo, 0, "R")}


def diodo(texto="SS14", largo=32, catodo_izq=False, vidrio=False):
    """Ánodo a la izquierda y cátodo (franja) a la derecha, o al revés con catodo_izq.
    Con vidrio, el cuerpo naranja con franja negra de un 1N4148."""
    k = -1 if catodo_izq else 1
    cuerpo, borde, franja, letra = (("#eaa53c", "#a8670f", "#1e1e1e", "#4a2d00") if vidrio
                                    else ("#1e1e1e", "#000", "#cfcfcf", "#ddd"))
    s = [line(-largo, 0, -18, 0, "#9aa0a6", 2), line(18, 0, largo, 0, "#9aa0a6", 2)]
    s.append(rect(-18, -8, 36, 16, cuerpo, borde, 1, 6 if vidrio else 3)
             + rect(9 if k > 0 else -14, -8, 5, 16, franja))
    s.append(t(-4 * k, 3.5, texto, 7, letra))
    return "".join(s), {"A": (-largo * k, 0, "L" if k > 0 else "R"), "K": (largo * k, 0, "R" if k > 0 else "L")}


def sot23(texto="BSS138"):
    """G y S abajo, D arriba; origen en el centro."""
    s = [line(-8, 7, -8, 16, "#aaa", 2.2), line(8, 7, 8, 16, "#aaa", 2.2), line(0, -7, 0, -16, "#aaa", 2.2)]
    s.append(rect(-14, -8, 28, 16, "#202020", "#000", 1, 2))
    s.append(t(0, 3, "SS", 6, "#bbb"))
    return "".join(s), {"G": (-8, 16, "D"), "S": (8, 16, "D"), "D": (0, -16, "U")}


def sot23_6():
    """SRV05-4 (dibujado más grande): abajo IO1 GND IO2, arriba IO4 VP IO3; origen en el centro."""
    s = []
    for x in (-16, 0, 16):
        s.append(line(x, 9, x, 18, "#aaa", 2) + line(x, -9, x, -18, "#aaa", 2))
    s.append(rect(-25, -10, 50, 20, "#202020", "#000", 1, 2))
    s.append(t(0, 3.5, "SRV05-4", 7, "#bbb"))
    return "".join(s), {"IO1": (-16, 18, "D"), "GND": (0, 18, "D"), "IO2": (16, 18, "D"),
                        "IO4": (-16, -18, "U"), "VP": (0, -18, "U"), "IO3": (16, -18, "U")}


# ── integrados ───────────────────────────────────────────────────────────

def chip(nombre, izq, der, w=64, dip=True):
    """Integrado de 2 filas (DIP o SOIC). izq: pines 1..n arriba->abajo;
    der: pines 2n..n+1 arriba->abajo. Paso 18."""
    n = len(izq)
    h = n * 18 + 10
    s = []
    pata = 9 if dip else 6
    pines = {}
    for i, (a, b) in enumerate(zip(izq, der)):
        y = 14 + i * 18
        s.append(rect(-pata, y - 3, pata, 6, PLATA, "#888", .6) + rect(w, y - 3, pata, 6, PLATA, "#888", .6))
        pines[a] = (-pata, y, "L")
        pines[b] = (w + pata, y, "R")
    s.append(rect(0, 0, w, h, "#1f1f1f", "#000", 1.5, 3))
    s.append(path(f"M{w / 2 - 8} 0 a8 8 0 0 0 16 0", fill="#3a3a3a"))
    s.append(circ(9, 9, 3, "#444"))
    s.append(t(w / 2, h / 2 + 4, nombre, 10 if dip else 9, "#d8d8d8", weight="bold", rot=90))
    for i, (a, b) in enumerate(zip(izq, der)):
        y = 14 + i * 18
        s.append(t(4, y + 2.6, a.split("#")[0], 6.2, "#cfcfcf", "start", fam=MONO))
        s.append(t(w - 4, y + 2.6, b.split("#")[0], 6.2, "#cfcfcf", "end", fam=MONO))
    return "".join(s), pines


def pila():
    """Portapila CR2032; origen en el centro. + a la derecha, - abajo."""
    s = [rect(-46, -46, 92, 92, "#1f1f1f", "#000", 1.5, 14)]
    s.append(circ(0, 0, 38, PLATA, "#7b7f85", 1.5))
    s.append(t(0, -6, "CR2032", 10, "#3c3f44", weight="bold") + t(0, 10, "3V  +", 9, "#3c3f44"))
    s.append(rect(46, -6, 10, 12, PLATA, "#777", 1))
    return "".join(s), {"+": (56, 0, "R"), "-": (0, 46, "D")}


# ── conectores ───────────────────────────────────────────────────────────

def tira(n, hembra=False, paso=18):
    """Tira de pines horizontal; los pines quedan en y=10."""
    w = n * paso + 4
    s = [rect(0, 0, w, 20, "#1a1a1a", "#000", 1, 2)]
    pines = {}
    for i in range(n):
        x = 2 + paso / 2 + i * paso
        s.append(rect(x - 4, 6, 8, 8, "#111" if hembra else ORO, "#8a6a1a" if not hembra else "#000", .8))
        pines[str(i + 1)] = (x, 10, "U")
    return "".join(s), pines


def jst3():
    """Conector JST-XH de 3 vías vertical; placa a la izquierda, cable a la derecha."""
    s = [rect(0, 0, 30, 62, "#f3efe2", "#b3ab95", 1.5, 3), rect(6, 4, 18, 54, "#e2dccb")]
    pines = {}
    for i in range(3):
        y = 13 + i * 18
        s.append(rect(11, y - 4, 8, 8, ORO, "#8a6a1a", .8))
        pines[str(i + 1)] = (0, y, "L")
        pines[f"{i + 1}_ext"] = (30, y, "R")
    s.append(path("M0 4 l6 0 l-6 6 z", fill="#b3ab95"))
    return "".join(s), pines


def jumper_soldadura():
    s = [path("M-3 -9 a9 9 0 0 0 0 18 z", fill="#c97a3a", stroke="#8a4f1f"),
         path("M3 -9 a9 9 0 0 1 0 18 z", fill="#c97a3a", stroke="#8a4f1f")]
    s.append(line(-12, 0, -16, 0, "#c97a3a", 3) + line(12, 0, 16, 0, "#c97a3a", 3))
    return "".join(s), {"1": (-16, 0, "L"), "2": (16, 0, "R")}


# ── externos ─────────────────────────────────────────────────────────────

def oled():
    w, h = 150, 150
    s = [rect(0, 0, w, h, "#1d4fa0", "#0f2f66", 1.5, 6)]
    for x, y in ((10, 10), (w - 10, 10), (10, h - 10), (w - 10, h - 10)):
        s.append(circ(x, y, 5, "#e8e8e8", "#8a8a8a"))
    pines = {}
    for i, nom in enumerate(("VCC", "GND", "SCL", "SDA")):    # DIYmall: VCC·GND·SCL·SDA
        x = 48 + i * 18
        s.append(pin_oro(x, 12) + t(x, 30, nom, 7, "#fff", fam=MONO))
        pines[nom] = (x, 12, "U")
    s.append(rect(8, 38, 134, 92, "#0c0c0c", "#000", 1, 3))
    s.append(t(75, 56, "PPC RIEGO  12:34", 10, "#f7d33a", weight="bold", fam=MONO))
    s.append(t(75, 80, "23,4°C   52%", 11, "#5fd3ff", fam=MONO))
    s.append(t(75, 98, "VPD 1,25 kPa", 10, "#5fd3ff", fam=MONO))
    s.append(t(75, 116, "Riego 1: ON", 10, "#5fd3ff", fam=MONO))
    s.append(t(75, h + 16, "OLED 0,96\" DIYmall", 10, "#333", weight="bold"))
    return "".join(s), pines


def dht22():
    """DHT22 acostado, patas a la izquierda: 1 VCC, 2 DATA, 3 NC, 4 GND (de arriba a abajo)."""
    s = []
    pines = {}
    for i, nom in enumerate(("VCC", "DATA", "NC", "GND")):
        y = 18 + i * 16
        s.append(line(0, y, 26, y, "#b9b9b9", 3))
        pines[nom] = (0, y, "L")
    s.append(rect(26, 0, 110, 84, "#f4f3ee", "#b8b6aa", 1.5, 6))
    for r in range(4):
        for c in range(6):
            s.append(rect(40 + c * 15, 10 + r * 17, 10, 11, "#d8d6cb", rx=2))
    s.append(t(81, 106, "DHT22 (AM2302)", 10, "#333", weight="bold"))
    return "".join(s), pines


def sonda_ds18b20():
    """Sonda a prueba de agua; los 3 cables salen por la izquierda."""
    s = [path("M0 0 C20 0 24 14 44 14", stroke="#d32f2f", sw=4),
         path("M0 14 L44 14", stroke="#f2c200", sw=4),
         path("M0 28 C20 28 24 14 44 14", stroke="#222", sw=4)]
    s.append(rect(44, 8, 120, 12, "#151515", rx=6))
    s.append(rect(160, 4, 26, 20, "#111", rx=4))
    s.append(rect(184, 2, 110, 24, "url(#acero)", "#8a8f96", 1, 12))
    s.append(t(220, 52, "Sonda DS18B20", 10, "#333", weight="bold"))
    return "".join(s), {"VCC": (0, 0, "L"), "DATA": (0, 14, "L"), "GND": (0, 28, "L")}


def yfs201():
    s = []
    for x0 in (60, 190):
        s.append(rect(x0, 50, 60, 34, "#2a2a2a", "#000", 1, 3))
        for k in range(5):
            s.append(line(x0 + 8 + k * 10, 50, x0 + 8 + k * 10, 84, "#444", 2))
    s.append(circ(155, 67, 46, "#202020", "#000", 1.5))
    s.append(circ(155, 67, 30, "#2c2c2c", "#111", 1))
    s.append(path("M135 67 h36 m-10 -8 l10 8 l-10 8", stroke="#ddd", sw=3))
    s.append(t(155, 132, "Caudalímetro YF-S201", 10, "#333", weight="bold"))
    s.append(path("M135 26 C110 10 60 14 40 14", stroke="#d32f2f", sw=4))
    s.append(path("M141 24 C110 22 60 28 40 28", stroke="#f2c200", sw=4))
    s.append(path("M147 22 C120 36 70 42 40 42", stroke="#222", sw=4))
    s.append(path("M40 14 L0 14", stroke="#d32f2f", sw=4) + path("M40 28 L0 28", stroke="#f2c200", sw=4)
             + path("M40 42 L0 42", stroke="#222", sw=4))
    return "".join(s), {"VCC": (0, 14, "L"), "SIG": (0, 28, "L"), "GND": (0, 42, "L")}


def modulo_reles():
    """Placa de 8 relés: entradas arriba a la derecha, borneras abajo (NC COM NO)."""
    w, h = 780, 300
    s = [rect(0, 0, w, h, "#1b4f9c", "#0e2f63", 2, 8)]
    for x, y in ((12, 12), (w - 12, 12), (12, h - 12), (w - 12, h - 12)):
        s.append(circ(x, y, 7, "#e8e8e8", "#8a8a8a"))
    pines = {}
    # entradas y JD-VCC
    nombres = ["GND"] + [f"IN{i}" for i in range(1, 9)] + ["VCC"]
    x0 = 580
    s.append(rect(x0 - 4, 6, 10 * 18 + 8, 22, "#111", rx=2))
    for i, nom in enumerate(nombres):
        x = x0 + 9 + i * 18
        s.append(rect(x - 4, 13, 8, 8, ORO, "#8a6a1a", .8))
        s.append(t(x, 40, nom, 6.5, "#fff", fam=MONO, rot=-90, anchor="end"))
        pines[nom] = (x, 17, "U")
    jx = x0 - 260
    s.append(rect(jx - 4, 6, 3 * 18 + 8, 22, "#111", rx=2))
    for i, nom in enumerate(("GND", "JD-VCC", "VCC")):
        x = jx + 9 + i * 18
        s.append(rect(x - 4, 13, 8, 8, ORO, "#8a6a1a", .8))
        s.append(t(x, 40, nom, 6.5, "#fff", fam=MONO, rot=-90, anchor="end"))
        pines["JD_" + nom] = (x, 17, "U")
    s.append(rect(jx + 80, 10, 26, 14, "#111", "#000", 1, 2))
    s.append(line(jx + 74, 6, jx + 112, 28, "#ff5252", 3) + line(jx + 112, 6, jx + 74, 28, "#ff5252", 3))
    s.append(t(jx + 93, 42, "jumper VCC–JD-VCC", 7.5, "#ffd0cc", weight="bold"))
    s.append(t(jx + 93, 52, "afuera", 7.5, "#ffd0cc", weight="bold"))
    # canales
    for i in range(8):
        cx = 22 + i * 94
        s.append(rect(cx + 4, 80, 30, 18, "#f5f5f5", "#999", .8, 2))
        s.append(t(cx + 19, 92, "817", 6.5, "#333"))
        s.append(circ(cx + 54, 89, 5, "#ff5252", "#a00"))
        s.append(rect(cx, 106, 84, 100, "url(#rele)", "#0d3c7a", 1.2, 3))
        s.append(t(cx + 42, 130, "SONGLE", 7.5, "#e3f0ff", weight="bold"))
        s.append(t(cx + 42, 146, "SRD-05VDC", 7, "#e3f0ff"))
        s.append(t(cx + 42, 158, "-SL-C", 7, "#e3f0ff"))
        s.append(t(cx + 42, 180, "10A 250VAC", 6.5, "#e3f0ff"))
        s.append(t(cx + 42, 198, f"K{i + 1}", 10, "#fff", weight="bold"))
        s.append(rect(cx - 2, 222, 88, 52, "#2f8f3a", "#1b5e20", 1.5, 3))
        for k, nom in enumerate(("NC", "COM", "NO")):
            x = cx + 14 + k * 30
            s.append(tornillo(x, 240, 9))
            s.append(t(x, 266, nom, 7, "#fff", weight="bold"))
            s.append(rect(x - 5, 274, 10, 10, "#555"))
            pines[f"{nom}{i + 1}"] = (x, 284, "D")
    s.append(t(160, 58, "Módulo de 8 relés 5 V (optoacoplado)", 12, "#fff", weight="bold"))
    return "".join(s), pines


def electrovalvula(nombre):
    """Válvula de lavarropas, bobina abajo con dos terminales."""
    s = [rect(0, 20, 50, 36, "#dadada", "#8f8f8f", 1.2, 4)]
    for k in range(5):
        s.append(line(6 + k * 9, 20, 6 + k * 9, 56, "#a9a9a9", 2))
    s.append(rect(50, 10, 70, 56, "#f0f0f0", "#8f8f8f", 1.2, 8))
    s.append(rect(120, 26, 34, 22, "#dadada", "#8f8f8f", 1.2, 3))
    s.append(rect(56, 66, 58, 40, "#2b2b2b", "#000", 1.2, 4))
    s.append(t(85, 90, "220V~", 8, "#ddd"))
    pines = {}
    for nom, x in (("T1", 70), ("T2", 100)):
        s.append(rect(x - 4, 106, 8, 14, PLATA, "#777", .8))
        pines[nom] = (x, 120, "D")
    s.append(t(85, -8, nombre, 10, "#333", weight="bold"))
    return "".join(s), pines


def bomba(nombre):
    s = [rect(10, 14, 100, 62, "#9ea3a8", "#5f6368", 1.2, 10)]
    for k in range(6):
        s.append(line(22 + k * 14, 18, 22 + k * 14, 72, "#868b90", 2))
    s.append(circ(130, 45, 30, "#1e6fc7", "#0d3c7a", 1.5) + circ(130, 45, 10, "#0d3c7a"))
    s.append(rect(150, 30, 26, 14, "#1e6fc7", "#0d3c7a", 1))
    s.append(rect(40, 76, 60, 30, "#2b2b2b", "#000", 1.2, 4))
    pines = {}
    for nom, x in (("T1", 55), ("T2", 85)):
        s.append(rect(x - 4, 106, 8, 14, PLATA, "#777", .8))
        pines[nom] = (x, 120, "D")
    s.append(t(85, 0, nombre, 10, "#333", weight="bold"))
    return "".join(s), pines


def ventilador(nombre):
    s = [rect(20, 0, 106, 106, "#2a2a2a", "#000", 1.5, 10), circ(73, 53, 46, "#3a3a3a")]
    for k in range(5):
        s.append(path("M73 53 q30 -26 22 -44 q-12 14 -22 44 z", fill="#5a5a5a",
                      extra=f' transform="rotate({k * 72} 73 53)"'))
    s.append(circ(73, 53, 12, "#222", "#555"))
    pines = {}
    for nom, x in (("T1", 58), ("T2", 88)):
        s.append(rect(x - 4, 106, 8, 14, PLATA, "#777", .8))
        pines[nom] = (x, 120, "D")
    s.append(t(73, -10, nombre, 10, "#333", weight="bold"))
    return "".join(s), pines


def enchufe():
    """Ficha de 220 V (IRAM) con su cable saliendo hacia abajo."""
    s = [rect(18, 30, 84, 70, "#2d2d2d", "#000", 1.5, 14)]
    s.append(path("M38 30 l-10 -24 l7 -3 l10 25 z", fill=PLATA, stroke="#777"))
    s.append(path("M82 30 l10 -24 l-7 -3 l-10 25 z", fill=PLATA, stroke="#777"))
    s.append(rect(56, 2, 8, 28, PLATA, "#777", 1))
    s.append(rect(46, 100, 28, 30, "#2d2d2d", rx=6))
    s.append(t(60, 70, "220 V~", 10, "#ddd", weight="bold"))
    return "".join(s), {"L": (52, 130, "D"), "N": (68, 130, "D")}


def bandera(red, color, d="U"):
    """Símbolo de alimentación en el origen, apuntando hacia d (U/D/L/R)."""
    vx, vy = {"U": (0, -1), "D": (0, 1), "L": (-1, 0), "R": (1, 0)}[d]
    px, py = -vy, vx
    s = [line(0, 0, vx * 10, vy * 10, color, 2.6)]
    if red == "GND":
        for k, (dist, ancho) in enumerate(((10, 9), (14, 6), (18, 2.5))):
            cx, cy = vx * dist, vy * dist
            s.append(line(cx - px * ancho, cy - py * ancho, cx + px * ancho, cy + py * ancho, color, 2.4))
        return "".join(s)
    cx, cy = vx * 10, vy * 10
    s.append(line(cx - px * 8, cy - py * 8, cx + px * 8, cy + py * 8, color, 3))
    tx, ty = vx * 22, vy * 22 + 4
    anchor = "middle" if vx == 0 else ("start" if vx > 0 else "end")
    if vx != 0:
        tx, ty = vx * 14, 4
    s.append(t(tx, ty, red, 9.5, color, anchor, "bold"))
    return "".join(s)


def am2302():
    """DHT22 con carcasa (AM2302) y su cable; los 3 cables salen por la izquierda."""
    s = [path("M0 0 C14 0 18 14 34 14", stroke="#d32f2f", sw=4),
         path("M0 14 L34 14", stroke="#f2c200", sw=4),
         path("M0 28 C14 28 18 14 34 14", stroke="#222", sw=4)]
    s.append(rect(34, 9, 56, 10, "#151515", rx=5))
    s.append(rect(86, 6, 14, 16, "#111", rx=3))
    s.append(rect(98, -38, 84, 92, "#f6f5f0", "#bdbbb0", 1.5, 8))
    s.append(rect(182, -14, 22, 44, "#f6f5f0", "#bdbbb0", 1.5, 6) + circ(193, 8, 6, "#fff", "#bdbbb0", 1.2))
    for r in range(5):
        for c in range(3):
            s.append(rect(110 + c * 22, -28 + r * 16, 16, 8, "#d8d6cb", rx=3))
    s.append(t(140, 72, "DHT22 (AM2302)", 10, "#333", weight="bold"))
    return "".join(s), {"VCC": (0, 0, "L"), "DATA": (0, 14, "L"), "GND": (0, 28, "L")}


def modulo_pcf8574():
    """Módulo azul PCF8574: entrada en ángulo a la izquierda (VCC GND SDA SCL de arriba a
    abajo), tira amarilla P0-P7 abajo, jumpers A0-A2 y salida para encadenar a la derecha."""
    w, h = 340, 86
    s = [rect(0, 0, w, h, "#1d4fa0", "#0f2f66", 1.5, 5)]
    pines = {}
    s.append(rect(-18, 8, 18, 70, "#111", "#000", 1, 2))
    for i, nom in enumerate(("VCC", "GND", "SDA", "SCL")):
        y = 16 + i * 18
        s.append(line(-40, y, -18, y, ORO, 3.2))
        s.append(t(5, y + 3, nom, 7.5, "#fff", "start", "bold", fam=MONO))
        pines[nom] = (-40, y, "L")
    s.append(rect(52, 20, 62, 40, "#151515", "#000", 1, 2))
    for k in range(8):
        s.append(line(56 + k * 7.5, 16, 56 + k * 7.5, 20, "#bbb", 1.6) + line(56 + k * 7.5, 60, 56 + k * 7.5, 64, "#bbb", 1.6))
    s.append(t(83, 44, "PCF8574", 8, "#ddd", weight="bold"))
    for i in range(8):
        x = 120 + i * 18
        s.append(rect(x - 8, 68, 16, 18, "#f2c200", "#a88600", 1, 2))
        s.append(line(x, 86, x, 100, ORO, 3.2))
        s.append(t(x, 62, f"P{i}", 7, "#fff", weight="bold", fam=MONO))
        pines[f"P{i}"] = (x, 100, "D")
    for k, nom in enumerate(("A0", "A1", "A2")):
        x = 268 + k * 14
        s.append(rect(x - 5, 40, 10, 26, "#f2c200", "#a88600", 1, 2))
        s.append(t(x, 34, nom, 6.5, "#fff", fam=MONO))
    s.append(rect(312, 8, 20, 70, "#111", "#000", 1, 2))
    for i, nom in enumerate(("VCC", "GND", "SDA", "SCL")):
        y = 16 + i * 18
        s.append(rect(318, y - 4, 8, 8, "#000"))
        pines["sal_" + nom] = (322, y, "R")
    s.append(t(190, 22, "PCF8574 · I²C 0x27", 9.5, "#fff", weight="bold"))
    s.append(t(190, 36, "A0–A2 a VCC", 7.5, "#cfe0ff"))
    s.append(t(306, 8 - 3, "salida", 7, "#cfe0ff", "end"))
    return "".join(s), pines


def tiny_rtc(con_nombre=True):
    """Módulo Tiny RTC (DS1307), visto del lado de los componentes; tira arriba."""
    w, h = 130, 112
    s = [rect(0, 0, w, h, "#1f5fb3", "#0f3a7a", 1.5, 4)]
    s.append(circ(13, 15, 7, "#e8e8e8", "#8a8a8a") + circ(13, 97, 7, "#e8e8e8", "#8a8a8a"))
    s.append(rect(26, 4, 92, 18, "#111", rx=2))
    pines = {}
    for i, nom in enumerate(("GND", "VCC", "SDA", "SCL", "DS")):
        x = 35 + i * 18
        if nom == "DS":
            s.append(circ(x, 13, 4, "#1f5fb3", ORO, 1.5))
        else:
            s.append(rect(x - 3.5, 9.5, 7, 7, ORO) + line(x, 9, x, -8, ORO, 3.2))
            pines[nom] = (x, -8, "U")
        s.append(t(x, 32, nom, 6.5, "#fff", weight="bold", fam=MONO))
    s.append(rect(22, 42, 30, 22, "#151515", rx=1) + rect(22, 74, 30, 22, "#151515", rx=1))
    s.append(t(37, 56, "DS1307", 5.5, "#ccc") + t(37, 88, "24C32", 5.5, "#ccc"))
    s.append(rect(62, 44, 40, 9, PLATA, "#888", .8, 4))
    for k in range(3):
        s.append(rect(62 + k * 13, 72, 10, 6, "#e7d7b4", rx=1))
    s.append(t(81, 90, "332 332", 5.5, "#cfe0ff"))
    s.append(rect(106, 64, 6, 18, "#e2753a", rx=2))
    s.append(t(109, 92, "D1", 6, "#fff"))
    s.append(t(122, 56, "Tiny RTC", 7.5, "#fff", weight="bold", rot=90))
    for i in range(7):
        s.append(circ(24 + i * 15, 104, 3.2, "#1f5fb3", ORO, 1.2))
    if con_nombre:
        s.append(t(w / 2, h + 16, "Tiny RTC (DS1307)", 10, "#333", weight="bold"))
    return "".join(s), pines
