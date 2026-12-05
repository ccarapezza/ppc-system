"""Lámina ilustrada de conexiones (estilo Fritzing) de las placas de riego.

  python3 hardware/lamina/lamina.py            # las dos variantes
  python3 hardware/lamina/lamina.py nodemcu    # una sola

Genera hardware/riego-<variante>/riego-<variante>-lamina.svg. El PDF final
(lámina + esquema de KiCad) lo arma hardware/armar_pdf.sh.

Convenciones del dibujo: los cables llevan el color de su red (ver leyenda);
un punto es una unión; dos cables que se cruzan sin punto no se tocan. Las
banderas (⏚, +5V, +3V3) van a la red de ese nombre, y un rótulo blanco indica
que la conexión sigue en otro lado con el mismo nombre.
"""
import sys
from pathlib import Path

import partes as P

HW = Path(__file__).resolve().parent.parent
W, H = 2000, 1414

C = {
    "L": "#8d5a2b", "N": "#1f63c6", "+5V": "#e53935", "GND": "#263238", "+3V3": "#ef6c00",
    "SDA": "#1e88e5", "SCL": "#e0b100", "SDA_5V": "#5e35b1", "SCL_5V": "#9e9d24",
    "IN": "#00897b", "+5V_REL": "#d81b60", "GND_REL": "#757575", "DHT22": "#2e7d32",
    "DS18B20": "#7cb342", "CAUDAL": "#00acc1", "GPIO": "#8d8d8d", "VBAT": "#8e24aa",
    "VIN": "#e53935", "ROJO": "#d32f2f", "AMARILLO": "#f2c200", "NEGRO": "#222222",
}
# Armado de prueba en curso: marcas en naranja sobre el dibujo definitivo.
# Detalle en hardware/prueba/armado-prueba.html (página 3 del PDF).
# Cuando la placa quede como el diseño, poner PRUEBA = None y regenerar.
PRUEBA = {
    "fecha": "4/12/2026",
    # K1/K3: X2 rescatados de fuentes viejas; K2/K4 esperan los X2 de 100 nF
    "snubber": {3: "prueba: X2 0,68 µF gris", 1: "prueba: X2 0,47 µF amarillo",
                2: "prueba: sin conectar", 4: "prueba: sin conectar"},
}
NARANJA = "#d35400"

# Cinta de 10 hilos J2 -> módulo, en el orden GND, IN1..IN8, VCC
CINTA = ["#212121", "#6d4c41", "#e53935", "#fb8c00", "#f2c200", "#43a047", "#1e88e5", "#8e24aa", "#9e9e9e", "#d32f2f"]
ROT = {0: lambda x, y: (x, y), 90: lambda x, y: (-y, x), 180: lambda x, y: (-x, -y), 270: lambda x, y: (y, -x)}
VEC = {"U": (0, -1), "D": (0, 1), "L": (-1, 0), "R": (1, 0)}


class Lamina:
    def __init__(self, titulo, subtitulo):
        self.fondo, self.partes, self.bordes, self.cables, self.puntos, self.textos = [], [], [], [], [], []
        self.textos.append(P.t(40, 50, titulo, 25, "#1b2a22", "start", "bold"))
        self.textos.append(P.t(40, 74, subtitulo, 12.5, "#55635b", "start"))
        self.p = {}

    def poner(self, ref, parte, x, y, rot=0):
        svg, pines = parte
        tr = f"translate({x} {y})" + (f" rotate({rot})" if rot else "")
        self.partes.append(f'<g transform="{tr}">{svg}</g>')
        f = ROT[rot]
        self.p[ref] = {nom: (round(x + f(px, py)[0], 2), round(y + f(px, py)[1], 2))
                       for nom, (px, py, _) in pines.items()}

    def __call__(self, ref, pin):
        return self.p[ref][pin]

    def cable(self, color, *pts, ancho=4.2, curva=False):
        if curva:
            (x1, y1), (x2, y2) = pts[0], pts[-1]
            mx = (x1 + x2) / 2
            d = f"M{x1} {y1} C{mx} {y1} {mx} {y2} {x2} {y2}"
        else:
            d = "M" + " L".join(f"{x} {y}" for x, y in pts)
        estilo = ' stroke-linejoin="round" stroke-linecap="round"'
        self.bordes.append(P.path(d, stroke="#4a4a4a", sw=ancho + 2.2, extra=estilo))
        self.cables.append(P.path(d, stroke=color, sw=ancho, extra=estilo))

    def red(self, net, *pts, **kw):
        self.cable(C[net], *pts, **kw)

    def punto(self, net, x, y):
        self.puntos.append(P.circ(x, y, 5.2, C[net], "#000", 1.1))

    def bandera(self, net, x, y, d="U", largo=0):
        """Símbolo de alimentación en (x, y); con largo, primero un tramo de cable."""
        if largo:
            vx, vy = VEC[d]
            self.red(net, (x, y), (x + vx * largo, y + vy * largo), ancho=3)
            x, y = x + vx * largo, y + vy * largo
        self.puntos.append(f'<g transform="translate({x} {y})">{P.bandera(net, C[net], d)}</g>')

    def sin_conectar(self, x, y):
        self.puntos.append(P.line(x - 5, y - 5, x + 5, y + 5, "#c62828", 2)
                           + P.line(x - 5, y + 5, x + 5, y - 5, "#c62828", 2))

    def rotulo(self, net, x, y, texto, d="R", largo=8):
        """Rótulo de red con un tramo de cable: la conexión sigue en otro lado."""
        vx, vy = VEC[d]
        self.red(net, (x, y), (x + vx * largo, y + vy * largo), ancho=3)
        x, y = x + vx * largo, y + vy * largo
        w = 6.6 * len(texto) + 10
        if d in ("R", "L"):
            s = 1 if d == "R" else -1
            pts = (f"{x},{y} {x + s * 7},{y - 8} {x + s * (7 + w)},{y - 8} "
                   f"{x + s * (7 + w)},{y + 8} {x + s * 7},{y + 8}")
            self.puntos.append(f'<polygon points="{pts}" fill="#fff" stroke="{C[net]}" stroke-width="1.8"/>')
            self.textos.append(P.t(x + s * 11, y + 3.5, texto, 9, "#222", "start" if s > 0 else "end", "bold"))
        else:
            s = 1 if d == "D" else -1
            pts = (f"{x},{y} {x - 8},{y + s * 7} {x - 8},{y + s * (7 + w)} "
                   f"{x + 8},{y + s * (7 + w)} {x + 8},{y + s * 7}")
            self.puntos.append(f'<polygon points="{pts}" fill="#fff" stroke="{C[net]}" stroke-width="1.8"/>')
            self.textos.append(P.t(x + 3.5, y + s * 11, texto, 9, "#222", "end" if s > 0 else "start",
                                   "bold", rot=-90))

    def tag(self, x, y, s, color="#333", size=9.5, anchor="middle", weight="bold", rot=0):
        self.textos.append(P.t(x, y, s, size, color, anchor, weight, rot=rot))

    def nota(self, x, y, lineas, size=10.5, color="#3d4a42", anchor="start", weight="normal"):
        for i, ln in enumerate(lineas):
            self.textos.append(P.t(x, y + i * (size + 4), ln, size, color, anchor, weight))

    def caja(self, x, y, w, h, fill, stroke, rx=12, sw=2, dash=None):
        extra = f' stroke-dasharray="{dash}"' if dash else ""
        self.fondo.append(P.rect(x, y, w, h, fill, stroke, sw, rx, extra))

    def svg(self):
        return (f'<svg xmlns="http://www.w3.org/2000/svg" width="420mm" height="297mm" '
                f'viewBox="0 0 {W} {H}">\n<defs>{P.DEFS}</defs>\n'
                f'<rect width="{W}" height="{H}" fill="#ffffff"/>\n'
                + "\n".join(self.fondo) + "\n" + "\n".join(self.partes) + "\n"
                + "\n".join(self.bordes) + "\n" + "\n".join(self.cables) + "\n" + "\n".join(self.puntos) + "\n"
                + "\n".join(self.textos) + "\n</svg>\n")


# ── placa: 220 V y fuentes ───────────────────────────────────────────────

def placa(L, nombre):
    L.caja(260, 108, 1310, 712, "#dfeadb", "#5b8f5b", 16, 3)
    L.tag(1570, 100, f"Placa PPC Riego ({nombre}) · rev A", "#3d6b3d", 12, "end")


def zona_220(L):
    L.caja(272, 122, 520, 398, "url(#rayado)", "#e57373", 12, 2, "10 6")
    L.fondo.append(P.path("M296 130 l10 18 h-20 z", fill="#c62828"))
    L.tag(296, 146, "!", "#fff", 11)
    L.tag(312, 146, "220 V", "#c62828", 15, "start")
    L.fondo.append(P.rect(780, 136, 12, 370, "#ffffff", "#c9c9c9", 1, 6))
    L.tag(786, 534, "ranura de aislación (6 mm)", "#9a5a5a", 9)

    L.poner("J1", P.bornera(2, nombres=["L", "N"]), 282, 150)
    L.tag(300, 228, "J1", "#333", 10)
    L.poner("F1", P.fusible("F1 · T1A lento"), 350, 147)
    L.poner("RV1", P.varistor(60), 540, 225)
    L.tag(540, 270, "RV1", "#333", 9)
    L.poner("C1", P.cap_x2(60), 615, 225)
    L.tag(615, 262, "C1", "#333", 9)
    L.poner("PS1", P.hlk("HLK-PM01", "DC 5V 3W · lógica", menos_arriba=True), 706, 137)
    L.poner("PS2", P.hlk("HLK-5M05", "DC 5V 5W · bobinas", 180, 110), 706, 370)
    L.tag(786, 256, "PS1", "#333", 10)
    L.tag(796, 498, "PS2", "#333", 10)

    L.red("L", L("J1", "L"), L("F1", "1"))
    L.red("L", L("F1", "2"), L("PS1", "AC1"))
    for x in (540, 615, 655):
        L.punto("L", x, 165)
    L.red("L", L("RV1", "1"), (540, 165))
    L.red("L", L("C1", "1"), (615, 165))
    L.red("L", (655, 165), (655, 398), L("PS2", "AC1"))
    L.red("N", L("J1", "N"), (330, 195), (330, 285), (680, 285), (680, 209), L("PS1", "AC2"))
    L.red("N", L("RV1", "2"), (540, 285))
    L.red("N", L("C1", "2"), (615, 285))
    L.red("N", (632, 285), (632, 452), L("PS2", "AC2"))
    for x in (540, 615, 632):
        L.punto("N", x, 285)
    L.nota(290, 470, ["Varistor y X2 después del fusible:", "frenan los picos de la red."], 9.5, "#8a3b30")
    if PRUEBA:
        L.tag(290, 505, "Prueba: zona sin montar · 5 V de fuente externa (pág. 3)", NARANJA, 9.5, "start")


def fuentes(L):
    # PS1: GND arriba (y 165) y +5V abajo (y 300); los capacitores son peldaños
    n, p = L("PS1", "-"), L("PS1", "+")
    L.red("GND", n, (1000, 165))
    L.red("+5V", p, (884, 209), (884, 300), (1000, 300))
    L.bandera("GND", 1000, 165, "R")
    L.bandera("+5V", 1000, 300, "R")
    L.poner("D2", P.led(largo=18), 910, 196, 270)
    L.poner("R1", P.resistencia("1k", 22), 910, 254, 90)
    L.poner("C2", P.electrolitico("100µF", 44), 945, 232, 270)
    L.poner("C3", P.ceramico("104", 40), 978, 232, 90)
    for ref, a in (("D2", "K"), ("C2", "-"), ("C3", "1")):
        x, y = L(ref, a)
        L.red("GND", (x, 165), (x, y))
        L.punto("GND", x, 165)
    L.red("+5V", L("D2", "A"), L("R1", "1"))
    for ref, b in (("R1", "2"), ("C2", "+"), ("C3", "2")):
        x, y = L(ref, b)
        L.red("+5V", (x, y), (x, 300))
        L.punto("+5V", x, 300)
    L.tag(898, 200, "D2", "#333", 9, "end")
    L.tag(898, 258, "R1", "#333", 9, "end")
    L.tag(962, 326, "C2  C3", "#333", 9)

    # PS2: aparte, sólo para las bobinas -> C4, C5 -> J3
    vp, vn = L("PS2", "+"), L("PS2", "-")
    L.red("+5V_REL", vp, (960, 398), (960, 552), (621, 552), (621, 810))
    L.red("GND_REL", vn, (905, 452), (905, 540), (603, 540), (603, 810))
    L.poner("C4", P.electrolitico("470µF", 27.5), 932.5, 478, 180)
    L.poner("C5", P.ceramico("104", 27.5), 932.5, 516, 180)
    for x in (905, 960):
        for y in (478, 516):
            L.punto("GND_REL" if x == 905 else "+5V_REL", x, y)
    L.tag(932, 456, "C4", "#333", 9)
    L.tag(932, 534, "C5", "#333", 9)
    L.poner("J3", P.tira(3), 592, 800)
    L.bandera("+5V", *L("J3", "3"), "U", 14)
    L.tag(586, 796, "J3", "#333", 10, "end")
    L.tag(714, 572, "+5V_REL y GND_REL no se unen con GND", "#a33a5f", 9, "start")
    if PRUEBA:
        L.tag(714, 586, "prueba con una sola fuente: se unen en la fuente (pág. 3)", NARANJA, 9, "start")


# ── microcontroladores ───────────────────────────────────────────────────

def micro_nodemcu(L):
    L.poner("U1", P.nodemcu(), 1070, 148)
    L.tag(1170, 140, "U1 · NodeMCU v3 LoLin (en dos tiras hembra)", "#333", 10)
    pin = lambda n: L("U1", n)
    for n in ("L3", "L4", "L5", "L6", "L7", "L8", "L9", "L12", "L13", "R4", "R11", "R12", "R13"):
        L.sin_conectar(*pin(n))
    for n in ("L2", "L10", "L14"):
        L.bandera("GND", *pin(n), "L", 6)
    L.bandera("+3V3", *pin("L11"), "L", 6)
    L.poner("D1", P.diodo("SS14", 26), 1040, 462)
    L.red("VIN", pin("L15"), L("D1", "K"))
    L.bandera("+5V", *L("D1", "A"), "L", 4)
    L.tag(1040, 482, "D1", "#333", 9)
    L.rotulo("GPIO", *pin("L1"), "A0", "L")
    L.rotulo("GPIO", *pin("R1"), "GPIO16", "R")
    L.rotulo("GPIO", *pin("R10"), "GPIO13", "R")
    L.nota(1128, 542, ["El 3,3 V sale del regulador del NodeMCU.",
                       "Los pines 3V y G repetidos están unidos en el módulo."], 8.5, "#666", "middle")
    return {"SCL": pin("R2"), "SDA": pin("R3"), "DS18B20": pin("R5"), "DHT22": pin("R8"), "CAUDAL": pin("R9"),
            "lanes": {"DS18B20": 1336, "DHT22": 1344, "CAUDAL": 1352}}


def micro_c3(L):
    L.poner("U1", P.supermini(), 1120, 200)
    L.tag(1195, 130, "U1 · ESP32-C3 SuperMini (en dos tiras hembra)", "#333", 10)
    pin = lambda n: L("U1", n)
    for n in ("L4", "L5", "R6"):
        L.sin_conectar(*pin(n))
    L.bandera("GND", *pin("R2"), "R", 6)
    L.bandera("+3V3", *pin("R3"), "R", 6)
    L.poner("D1", P.diodo("SS14", 24, catodo_izq=True), 1284, 240)
    L.red("VIN", pin("R1"), L("D1", "K"))
    L.bandera("+5V", *L("D1", "A"), "R", 4)
    L.tag(1284, 226, "D1", "#333", 9)
    for n, nom in (("L6", "GPIO10"), ("L7", "GPIO20"), ("L8", "GPIO21")):
        L.rotulo("GPIO", *pin(n), nom, "L", 4)
    for n, nom in (("R7", "GPIO1"), ("R8", "GPIO0")):
        L.rotulo("GPIO", *pin(n), nom, "R", 4)
    L.nota(1110, 420, ["GPIO2, 8 y 9: arranque, sin usar.", "El 3,3 V sale del regulador del módulo.",
                       "El pin 5V es el 5V del USB: por eso D1."], 8.5, "#666")
    return {"SCL": pin("L3"), "SDA": pin("L2"), "DS18B20": pin("R4"), "DHT22": pin("R5"), "CAUDAL": pin("L1"),
            "lanes": {"DS18B20": 1336, "DHT22": 1326, "CAUDAL": 1346}}


# ── sensores (arriba a la derecha) ───────────────────────────────────────

CON = {"DS18B20": "J5", "DHT22": "J4", "CAUDAL": "J6"}


def sensores(L, m, orden):
    """orden: filas de arriba a abajo (y 200, 336, 472)."""
    filas = dict(zip(orden, (200, 336, 472)))
    xj = 1538
    for net, y in filas.items():
        L.poner(CON[net], P.jst3(), xj, y - 31)
        L.tag(xj + 15, y - 38, CON[net], "#333", 10)
        L.bandera("+5V" if net == "CAUDAL" else "+3V3", *L(CON[net], "1"), "L", 8)
        L.bandera("GND", *L(CON[net], "3"), "L", 8)
    entrada = {}
    for net, y in filas.items():
        x0, y0 = m[net]
        if net == "CAUDAL" and x0 < 1200:     # C3: GPIO5 queda del otro lado, va por arriba
            L.red(net, (x0, y0), (1104, y0), (1104, 150), (1346, 150), (1346, y))
            entrada[net] = 1346
        else:
            lane = m["lanes"][net]
            if abs(y0 - y) > 0.5:
                L.red(net, (x0, y0), (lane, y0), (lane, y))
            else:
                L.red(net, (x0, y0), (lane, y))
            entrada[net] = lane
    # DS18B20 y DHT22: 100 Ω en serie y pull-up de 4k7 a +3V3
    for net, rs, rp in (("DS18B20", "R8", "R9"), ("DHT22", "R6", "R7")):
        y = filas[net]
        L.poner(rs, P.resistencia("100", 20), 1395, y)
        L.tag(1395, y + 20, f"{rs} 100Ω", "#333", 8.5)
        L.red(net, (entrada[net], y), L(rs, "1"))
        L.red(net, L(rs, "2"), L(CON[net], "2"))
        L.poner(rp, P.resistencia("4k7", 18), 1440, y - 30, 90)
        L.tag(1428, y - 26, rp, "#333", 8.5, "end")
        L.red(net, L(rp, "2"), (1440, y))
        L.punto(net, 1440, y)
        L.bandera("+3V3", *L(rp, "1"), "U")
    # Caudalímetro: R10 10k a +3V3 y C10 1nF a GND del lado del micro; D7 1N4148 hacia J6
    # (el sensor sólo puede bajar la línea; sus 5 V no pasan al micro)
    y = filas["CAUDAL"]
    L.poner("D7", P.diodo("4148", 24, vidrio=True), 1450, y)
    L.red("CAUDAL", (entrada["CAUDAL"], y), L("D7", "A"))
    L.red("CAUDAL", L("D7", "K"), L("J6", "2"))
    L.tag(1450, y + 22, "D7", "#333", 8.5)
    L.poner("R10", P.resistencia("10k", 16), 1376, y - 30, 90)
    L.red("CAUDAL", L("R10", "2"), (1376, y))
    L.punto("CAUDAL", 1376, y)
    L.bandera("+3V3", *L("R10", "1"), "U")
    L.tag(1364, y - 26, "R10", "#333", 8.5, "end")
    L.poner("C10", P.ceramico("102", 16), 1396, y + 28, 90)
    L.red("CAUDAL", L("C10", "1"), (1396, y))
    L.punto("CAUDAL", 1396, y)
    L.bandera("GND", *L("C10", "2"), "D")
    L.tag(1408, y + 32, "C10", "#333", 8.5, "start")
    return filas


# ── abajo: PCF8574, bus I²C (todo a 3,3 V), reloj, J7, J8 ─────────────────

def modulos(L):
    """Conectores J2 (módulo PCF8574) y J9 (Tiny RTC) en el borde, y los módulos con su cable."""
    L.poner("J2", P.tira(4), 657, 800)
    L.tag(738, 818, "J2", "#333", 10, "start")
    L.poner("J9", P.tira(4), 1180, 800)
    L.tag(1264, 818, "J9", "#333", 10, "start")
    j2 = {n: L("J2", str(i + 1)) for i, n in enumerate(("VCC", "GND", "SDA", "SCL"))}
    j9 = {n: L("J9", str(i + 1)) for i, n in enumerate(("SDA", "SCL", "GND", "VCC"))}
    for j, net in ((j2, "+3V3"), (j9, "+5V")):
        x, y = j["VCC"]
        L.red(net, (x, y), (x, y - 10), ancho=3)
        L.bandera(net, x, y - 10, "U")
    for j in (j2, j9):
        x, y = j["GND"]
        L.red("GND", (x, y), (x, y - 10), ancho=3)
    # GND de J2 y J9: bandera hacia arriba con un tramo corto
    for j in (j2, j9):
        x, y = j["GND"]
        L.puntos.append(f'<g transform="translate({x} {y - 10}) rotate(180)">{P.bandera("GND", C["GND"], "D")}</g>')

    L.poner("PCF", P.modulo_pcf8574(), 761, 860)
    L.poner("RTC", P.tiny_rtc(False), 1150, 848)
    for i, (n, col) in enumerate(zip(("VCC", "GND", "SDA", "SCL"), ("+3V3", "NEGRO", "SDA", "SCL"))):
        L.red(col, j2[n], L("PCF", n), curva=True)
    for n, col in zip(("GND", "VCC", "SDA", "SCL"), ("NEGRO", "ROJO", "SDA", "SCL")):
        L.red(col, j9[n], L("RTC", n), curva=True)
    L.nota(1296, 872, ["Tiny RTC (DS1307)", "va a J9 · pila atrás", "sacale sus 2 pull-ups", "de SDA y SCL"], 9.5, "#333")
    return j2, j9


def bus_a_modulos(L, j2, j9):
    """Sin adaptador de nivel: SDA y SCL de 3,3 V van directo a J2 (PCF8574) y J9 (reloj)."""
    L.red("SDA", (1150, 702), (j2["SDA"][0], 702), j2["SDA"])
    L.red("SCL", (1182, 770), (j2["SCL"][0], 770), j2["SCL"])
    L.red("SDA", (1060, 702), (1060, 794), (j9["SDA"][0], 794), j9["SDA"])
    L.red("SCL", (1072, 770), (1072, 786), (j9["SCL"][0], 786), j9["SCL"])
    L.punto("SDA", 1060, 702)
    L.punto("SCL", 1072, 770)
    L.tag(870, 662, "PCF8574 (J2) y Tiny RTC (J9) en el mismo bus de 3,3 V, sin adaptador", C["SDA"], 9)
    return (1150, 702), (1182, 770)


def bus_i2c(L, m, q1s, q2s, variante):
    """SCL (y 596) y SDA (y 614) de 3,3 V: micro, módulos (J2, J9), pull-ups y J7."""
    yscl, ysda = 596, 614
    (xs, ys), (xd, yd) = m["SCL"], m["SDA"]
    if variante == "nodemcu":
        ls, ld = 1282, 1274
        L.red("SCL", (xs, ys), (ls, ys), (ls, yscl))
        L.red("SDA", (xd, yd), (ld, yd), (ld, ysda))
        L.red("SCL", (1182, yscl), (1550, yscl))
        L.red("SDA", (1150, ysda), (1550, ysda))
        L.punto("SCL", ls, yscl)
        L.punto("SDA", ld, ysda)
    else:
        ls, ld = 1062, 1050
        L.red("SCL", (xs, ys), (ls, ys), (ls, yscl), (1550, yscl))
        L.red("SDA", (xd, yd), (ld, yd), (ld, ysda), (1550, ysda))
    L.red("SDA", q1s, (1150, ysda))
    L.red("SCL", q2s, (1182, yscl))
    if variante != "nodemcu":
        L.punto("SDA", 1150, ysda)
        L.punto("SCL", 1182, yscl)
    # pull-ups del lado de 3,3 V
    L.poner("R2", P.resistencia("4k7", 16), 1214, ysda + 30, 90)
    L.red("SDA", L("R2", "1"), (1214, ysda))
    L.punto("SDA", 1214, ysda)
    L.bandera("+3V3", *L("R2", "2"), "D")
    L.tag(1226, ysda + 34, "R2", "#333", 8.5, "start")
    L.poner("R3", P.resistencia("4k7", 16), 1236, yscl - 30, 90)
    L.red("SCL", L("R3", "2"), (1236, yscl))
    L.punto("SCL", 1236, yscl)
    L.bandera("+3V3", *L("R3", "1"), "U")
    L.tag(1248, yscl - 26, "R3", "#333", 8.5, "start")
    # J7 en el borde derecho: GND, VCC, SCL, SDA de arriba a abajo
    L.poner("J7", P.tira(4), 1570, 560, 90)
    L.tag(1560, 652, "J7", "#333", 10)
    L.bandera("+3V3", *L("J7", "1"), "L", 10)
    L.bandera("GND", *L("J7", "2"), "L", 10)
    L.tag(1330, ysda + 20, "bus I²C de 3,3 V", C["SDA"], 9.5)
    return yscl, ysda


def j8(L, nombres):
    L.poner("J8", P.tira(len(nombres)), 1330, 800)
    L.tag(1326, 760, "J8 (pines libres)", "#333", 9.5, "end")
    for i, nom in enumerate(nombres):
        x, y = L("J8", str(i + 1))
        if nom in ("GND", "+3V3"):
            d = "L" if i == 0 else "R"
            x2 = x - 10 if i == 0 else x + 10
            L.red(nom, (x, y), (x, y - 12), (x2, y - 12), ancho=3)
            L.bandera(nom, x2, y - 12, d)
        else:
            L.rotulo("GPIO", x, y, nom, "U", 6)


# ── externos ─────────────────────────────────────────────────────────────

def externos_sensores(L, filas):
    colores = ("ROJO", "AMARILLO", "NEGRO")
    y = filas["DS18B20"]
    L.poner("SDS", P.sonda_ds18b20(), 1650, y - 14)
    for i, (n, col) in enumerate(zip(("VCC", "DATA", "GND"), colores)):
        L.red(col, L("J5", f"{i + 1}_ext"), L("SDS", n), curva=True)
    y = filas["DHT22"]
    L.poner("SDHT", P.am2302(), 1650, y - 14)
    for i, (n, col) in enumerate(zip(("VCC", "DATA", "GND"), colores)):
        L.red(col, L("J4", f"{i + 1}_ext"), L("SDHT", n), curva=True)
    y = filas["CAUDAL"]
    L.poner("SYF", P.yfs201(), 1680, y - 28)
    for i, (n, col) in enumerate(zip(("VCC", "SIG", "GND"), colores)):
        L.red(col, L("J6", f"{i + 1}_ext"), L("SYF", n), curva=True)
    L.poner("OLED", P.oled(), 1780, 700)
    for i, (n, col) in enumerate(zip(("VCC", "GND", "SCL", "SDA"), ("ROJO", "NEGRO", "SCL", "SDA"))):
        L.red(col, L("J7", str(i + 1)), L("OLED", n), curva=True)


def reles_y_cargas(L):
    L.poner("MR", P.modulo_reles(), 274, 1000)
    for i in range(8):
        L.cable(CINTA[i + 1], L("PCF", f"P{i}"), L("MR", f"IN{i + 1}"), ancho=4)
    L.sin_conectar(*L("MR", "GND"))
    L.sin_conectar(*L("MR", "VCC"))
    L.cable(C["GND_REL"], L("J3", "1"), L("MR", "JD_GND"), ancho=4)
    L.cable(C["+5V_REL"], L("J3", "2"), L("MR", "JD_JD-VCC"), ancho=4)
    L.cable(C["+5V"], L("J3", "3"), L("MR", "JD_VCC"), ancho=4)
    L.nota(250, 902, ["J3 → GND · JD-VCC · VCC del conector JD (sin el jumper):",
                      "bobinas en +5V_REL y entradas (optos) en +5V de la lógica.",
                      "P0…P7 del PCF8574 → IN1…IN8 con 8 duponts.",
                      "VCC y GND del conector de entradas: sin conectar.",
                      "Relé apagado: el LED de su canal, totalmente apagado."], 9.5, "#444")

    # Cargas de izquierda a derecha: K4 ventilador, K3 bomba, K2 y K1 electroválvulas
    cargas = [(4, P.ventilador("Ventilador · K4")), (3, P.bomba("Bomba (tanque) · K3")),
              (2, P.electrovalvula("Electroválvula 2 · K2")), (1, P.electrovalvula("Electroválvula 1 · K1"))]
    x, ycarga = 1110, 1000
    entradas = {}
    for k, parte in cargas:
        ref = f"CARGA{k}"
        L.poner(ref, parte, x, ycarga)
        t1, t2 = L(ref, "T1"), L(ref, "T2")
        xa, xb, yb = x + 4, x + 178, ycarga + 150
        L.red("L", t1, (t1[0], yb), (xa, yb), (xa, 1330))
        L.red("N", t2, (t2[0], yb - 10), (xb, yb - 10), (xb, 980))
        L.punto("L", xa, yb)
        L.punto("N", xb, yb - 10)
        # varistor y snubber en los bornes de la carga
        ym, yr = yb + 44, yb + 112
        L.poner(f"MOV{k}", P.varistor(30, ("471", "K")), (xa + xb) / 2, ym, 90)
        m1, m2 = sorted((L(f"MOV{k}", "1"), L(f"MOV{k}", "2")))
        L.red("L", m1, (xa, ym))
        L.red("N", m2, (xb, ym))
        L.punto("L", xa, ym)
        L.punto("N", xb, ym)
        L.tag((xa + xb) / 2, ym + 36, "varistor 10D471K", "#555", 8.5)
        L.poner(f"RS{k}", P.resistencia("100", 24), xa + 42, yr)
        L.poner(f"CS{k}", P.cap_x2(26), xa + 128, yr, 90)
        r1, r2 = L(f"RS{k}", "1"), L(f"RS{k}", "2")
        c1, c2 = sorted((L(f"CS{k}", "1"), L(f"CS{k}", "2")))
        L.red("L", r1, (xa, yr))
        L.punto("L", xa, yr)
        L.cable("#9aa0a6", r2, c1, ancho=2.4)
        L.red("N", c2, (xb, yr))
        L.punto("N", xb, yr)
        L.tag((xa + xb) / 2, yr + 40, "snubber: 100 Ω 1 W + 100 nF X2", "#555", 8.5)
        if PRUEBA:
            L.tag((xa + xb) / 2, yr + 54, PRUEBA["snubber"][k], NARANJA, 8.5)
        entradas[k] = ((xa, 1330), (xb, 980))
        x += 215
    return entradas


def red_220_externa(L, entradas):
    """Ficha, bornera de distribución, fusible de cargas y cableado a los relés."""
    L.poner("ENCH", P.enchufe(), 60, 110)
    L.tag(120, 100, "a la red", "#333", 10)
    L.poner("BD", P.bornera(2, "#e0e0e0", ["L", "N"]), 110, 330)
    L.tag(128, 408, "bornera de", "#333", 9)
    L.tag(128, 420, "distribución", "#333", 9)
    L.red("L", L("ENCH", "L"), (112, 300), (98, 300), (98, 345), L("BD", "L_ext"))
    L.red("N", L("ENCH", "N"), (128, 290), (86, 290), (86, 375), L("BD", "N_ext"))
    # a la placa
    L.red("L", L("BD", "L"), (200, 345), (200, 165), L("J1", "L_ext"))
    L.red("N", L("BD", "N"), (214, 375), (214, 195), L("J1", "N_ext"))
    # a las cargas
    L.punto("L", 172, 345)
    L.punto("N", 158, 375)
    L.poner("FC", P.fusible("fusible de cargas 3 A"), 60, 548, 90)
    if PRUEBA:
        L.nota(78, 596, ["Prueba: todavía", "sin fusible. Poné", "el T3A lento", "apenas lo consigas."],
               9.5, NARANJA, weight="bold")
    L.red("L", (172, 345), (172, 470), (42, 470), L("FC", "1"))
    com = [L("MR", f"COM{k}") for k in (1, 2, 3, 4)]
    L.red("L", L("FC", "2"), (42, 1310), (com[0][0], 1310), com[0])
    for a, b in zip(com, com[1:]):
        L.red("L", a, (a[0], 1310), (b[0], 1310), b)
    for c in com:
        L.punto("L", c[0], 1310)
    L.red("N", (158, 375), (158, 450), (20, 450), (20, 1398), (1988, 1398), (1988, 970),
          (entradas[4][1][0], 970))
    xs = sorted(e[1][0] for e in entradas.values())
    for x in xs:
        L.red("N", (x, 970), (x, 980))
        L.punto("N", x, 970)
    for k in (4, 3, 2, 1):
        no = L("MR", f"NO{k}")
        (xa, ya), _ = entradas[k]
        prof = 1316 + k * 10
        L.red("L", no, (no[0], prof), (xa, prof), (xa, ya))
    L.nota(290, 1374, ["Fase (marrón): fusible de cargas → COM de cada relé → NO → carga.",
                       "Neutro (azul): directo a cada carga. Canales 5 a 8 libres."], 10, "#5a3d20")


def leyenda(L):
    x0, y0 = 880, 20
    L.caja(x0 - 12, y0 - 6, 1120 - 0, 78, "#ffffff", "#c8d3cb", 10, 1.5)
    items = [("L", "fase 220 V"), ("N", "neutro 220 V"), ("+5V", "+5 V lógica"), ("GND", "GND lógica"),
             ("+3V3", "+3,3 V"), ("SDA", "SDA (3,3 V)"), ("SCL", "SCL (3,3 V)"), ("CAUDAL", "caudalímetro"),
             ("IN", "IN1–IN8"), ("+5V_REL", "+5 V bobinas"), ("GND_REL", "GND bobinas")]
    for i, (net, txt) in enumerate(items):
        cx, cy = x0 + (i % 6) * 178, y0 + 12 + (i // 6) * 22
        L.cable(C[net], (cx, cy), (cx + 26, cy), ancho=5)
        L.tag(cx + 34, cy + 4, txt, "#333", 10, "start", "normal")
    L.tag(x0, y0 + 64, "Un punto es una unión; los cruces sin punto no se tocan. Las banderas GND, +5V y +3V3 van a esa red. "
                       "Rótulo blanco: sigue en otro lado con el mismo nombre.", "#555", 9.5, "start", "normal")


def armar(variante):
    nombre = {"nodemcu": "NodeMCU v3 LoLin", "c3": "ESP32-C3 SuperMini"}[variante]
    L = Lamina(f"PPC Riego — {nombre}",
               "Vista de conexiones. Dibujo ilustrativo, no a escala: manda el esquema de la página 2.")
    placa(L, "NodeMCU" if variante == "nodemcu" else "ESP32-C3")
    if PRUEBA:
        L.tag(280, 100, f"Armado de prueba del {PRUEBA['fecha']}: lo naranja cambia, ver la página 3.",
              NARANJA, 11, "start")
    zona_220(L)
    fuentes(L)
    if variante == "nodemcu":
        m = micro_nodemcu(L)
        filas = sensores(L, m, ("DS18B20", "DHT22", "CAUDAL"))
    else:
        m = micro_c3(L)
        filas = sensores(L, m, ("CAUDAL", "DS18B20", "DHT22"))
    j2, j9 = modulos(L)
    q1s, q2s = bus_a_modulos(L, j2, j9)
    bus_i2c(L, m, q1s, q2s, variante)
    j8(L, ["+3V3", "GPIO13", "GPIO16", "A0", "GND"] if variante == "nodemcu"
       else ["+3V3", "GPIO0", "GPIO1", "GPIO10", "GPIO20", "GPIO21", "GND"])
    externos_sensores(L, filas)
    entradas = reles_y_cargas(L)
    red_220_externa(L, entradas)
    leyenda(L)
    svg = HW / f"riego-{variante}" / f"riego-{variante}-lamina.svg"
    svg.write_text(L.svg())
    return svg


if __name__ == "__main__":
    for v in sys.argv[1:] or ["nodemcu", "c3"]:
        print(armar(v))
