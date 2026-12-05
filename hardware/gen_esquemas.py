"""Genera los esquemas de las dos placas de riego (KiCad 9):

  hardware/riego-nodemcu/riego-nodemcu.kicad_sch  (NodeMCU v3 LoLin)
  hardware/riego-c3/riego-c3.kicad_sch            (ESP32-C3 SuperMini)

Las dos comparten todo menos el microcontrolador: entrada de 220 V con dos
fuentes (lógica y bobinas de relés, separadas para que el optoacoplador del
módulo de relés aísle de verdad), bus I²C todo a 3,3 V (sin adaptador de nivel)
con el módulo PCF8574 para las 8 entradas de relés y el Tiny RTC (DS1307),
DHT22 y DS18B20 con pull-up y 100 Ω en serie, caudalímetro y conector de pantalla.

Correr con el Python del servidor kicad-sch-api:
  ~/.local/mcp-kicad/bin/python -I hardware/gen_esquemas.py [nodemcu] [c3]

Ojo: regenera los .kicad_sch desde cero. Si se editan a mano en KiCad, no
volver a correrlo (o pasar los cambios acá antes).
"""
import json
import logging
import re
import sys
from pathlib import Path

logging.disable(logging.CRITICAL)
import kicad_sch_api as ksa  # noqa: E402
from kicad_sch_api.library.cache import get_symbol_cache  # noqa: E402

HW = Path(__file__).resolve().parent
get_symbol_cache().add_library_path(HW / "lib" / "PPC_Modulos.kicad_sym")

G = 2.54
FP = {
    "R": "Resistor_SMD:R_0805_2012Metric",
    "C": "Capacitor_SMD:C_0805_2012Metric",
    "CP6": "Capacitor_THT:CP_Radial_D6.3mm_P2.50mm",
    "CP8": "Capacitor_THT:CP_Radial_D8.0mm_P3.50mm",
    "LED": "LED_SMD:LED_0805_2012Metric",
    "X2": "Capacitor_THT:C_Rect_L13.0mm_W5.0mm_P10.00mm_FKS3_FKP3_MKS4",
    "MOV": "Varistor:RV_Disc_D12mm_W4.2mm_P7.5mm",
    "FUSE": "Fuse:Fuseholder_Cylinder-5x20mm_Schurter_0031_8201_Horizontal_Open",
    "AC": "TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-2-5.08_1x02_P5.08mm_Horizontal",
    "XH3": "Connector_JST:JST_XH_B3B-XH-A_1x03_P2.50mm_Vertical",
    "BAT": "Battery:BatteryHolder_Keystone_3002_1x2032",
    "SJ": "Jumper:SolderJumper-2_P1.3mm_Open_RoundedPad1.0x1.5mm",
}
# Pasivos de 2 pines: los textos van a la derecha (verticales) o arriba/abajo
DOS_PINES = ("Device:R", "Device:C", "Device:C_Polarized", "Device:Varistor",
             "Device:Fuse", "Device:Battery_Cell", "Device:LED", "Diode:SS14", "Device:D")
ACOSTADOS = ("Device:LED", "Diode:SS14", "Device:D")   # símbolos horizontales sin girar


# Huella por defecto de los símbolos de librería (kicad-sch-api no la copia)
FP_LIB = {
    "Converter_ACDC:HLK-PM01": "Converter_ACDC:Converter_ACDC_Hi-Link_HLK-PMxx",
    "Converter_ACDC:HLK-5M05": "Converter_ACDC:Converter_ACDC_Hi-Link_HLK-5Mxx",
    "Transistor_FET:BSS138": "Package_TO_SOT_SMD:SOT-23",
    "Interface_Expansion:PCF8574P": "Package_DIP:DIP-16_W7.62mm",
    "Timer_RTC:DS3231M": "Package_SO:SOIC-16W_7.5x10.3mm_P1.27mm",
    "Power_Protection:SRV05-4": "Package_TO_SOT_SMD:SOT-23-6",
    "Diode:SS14": "Diode_SMD:D_SMA",
    "Diode:1N4148": "Diode_THT:D_DO-35_SOD27_P7.62mm_Horizontal",
}


def hdr(n):
    return f"Connector_PinHeader_2.54mm:PinHeader_1x{n:02d}_P2.54mm_Vertical"


# Dirección hacia afuera del pin -> vector en pantalla (Y hacia abajo)
VEC = {0: (1, 0), 90: (0, -1), 180: (-1, 0), 270: (0, 1)}


def r2(v):
    return round(v, 2)


class Hoja:
    def __init__(self, titulo, rev, comentarios):
        self.s = ksa.create_schematic(titulo)
        self.s.set_paper_size("A3")
        self.s.set_title_block(title=titulo, date="2026-12-04", rev=rev,
                               company="PPC", comments=comentarios)
        self.npwr = 0
        self.nflg = 0
        self.c = {}
        self.campos = []   # (ref, campo, x, y, justificado, rot)
        self.externos = []  # módulos que van por cable: fuera del PCB y de la lista

    # ── componentes ──────────────────────────────────────────────────────
    def part(self, lib, ref, value, x, y, rot=0, fp=None, **props):
        fp = fp or FP_LIB.get(lib)
        comp = self.s.components.add(lib, reference=ref, value=value,
                                     position=(x, y), rotation=rot,
                                     footprint=fp, **props)
        self.c[ref] = comp
        if lib in DOS_PINES:
            vertical = (rot in (0, 180)) != (lib in ACOSTADOS)
            if vertical:             # textos a la derecha
                self.campo(ref, "Reference", x + 2.54, y - 1.27, "left")
                self.campo(ref, "Value", x + 2.54, y + 1.27, "left")
            else:                    # horizontal: arriba y abajo
                self.campo(ref, "Reference", x, y - 2.79, "center")
                self.campo(ref, "Value", x, y + 2.79, "center")
        return comp

    def campo(self, ref, nombre, x, y, just, rot=None):
        if rot is None:
            rot = int(self.c[ref].rotation) % 360
        self.campos.append((ref, nombre, r2(x), r2(y), just, rot))

    def pin(self, ref, num):
        """Punta del pin en la hoja y dirección hacia afuera (0/90/180/270).

        Se calcula acá: la rotación de kicad-sch-api no coincide con KiCad."""
        comp = self.c[ref]
        for p in comp.pins:
            if p.number == str(num):
                px, py = p.position.x, -p.position.y
                rot = int(comp.rotation) % 360
                if rot == 90:
                    px, py = py, -px
                elif rot == 180:
                    px, py = -px, -py
                elif rot == 270:
                    px, py = -py, px
                out = (int(p.rotation) + 180 + rot) % 360
                return (r2(comp.position.x + px), r2(comp.position.y + py), out)
        raise KeyError(f"{ref} no tiene el pin {num}")

    def p(self, ref, num):
        return self.pin(ref, num)[:2]

    def stub(self, ref, num, largo=G):
        x, y, d = self.pin(ref, num)
        vx, vy = VEC[d]
        x2, y2 = r2(x + vx * largo), r2(y + vy * largo)
        self.s.add_wire((x, y), (x2, y2))
        return x2, y2, d

    # ── conexiones ───────────────────────────────────────────────────────
    def label_at(self, net, x, y, d):
        rot, just = {0: (0, "left"), 180: (180, "right"),
                     90: (90, "left"), 270: (270, "right")}[d]
        self.s._labels.add(net, (x, y), rotation=rot, justify_h=just, justify_v="bottom")
        self.s._sync_labels_to_data()

    def lab(self, ref, num, net, largo=G):
        x, y, d = self.stub(ref, num, largo)
        self.label_at(net, x, y, d)

    def simbolo(self, net, x, y, d):
        """Símbolo de alimentación en (x, y), con el cuerpo hacia d."""
        if net == "GND":
            rot = {270: 0, 90: 180, 0: 90, 180: 270}[d]
        else:
            rot = {90: 0, 270: 180, 0: 270, 180: 90}[d]
        self.npwr += 1
        ref = f"#PWR{self.npwr:03d}"
        comp = self.s.components.add(f"power:{net}", reference=ref, value=net,
                                     position=(x, y), rotation=rot)
        self.c[ref] = comp
        vx, vy = VEC[d]
        if d in (90, 270):
            self.campo(ref, "Value", x, y + vy * 4.6, "center", rot)
        else:
            self.campo(ref, "Value", x + vx * 3.3, y, "left" if vx > 0 else "right", rot)

    def pwr(self, ref, num, net, largo=G):
        x, y, d = self.stub(ref, num, largo)
        self.simbolo(net, x, y, d)

    def nc(self, ref, num):
        self.s.no_connects.add(self.p(ref, num))

    def flag(self, net, x, y):
        """PWR_FLAG: le dice al ERC que la red tiene quien la alimente."""
        self.nflg += 1
        self.s.components.add("power:PWR_FLAG", reference=f"#FLG{self.nflg:02d}",
                              value="PWR_FLAG", position=(x, y))
        if net:
            self.s.add_wire((x, y), (x, y + G))
            self.label_at(net, x, y + G, 270)

    def linea(self, *puntos):
        for a, b in zip(puntos, puntos[1:]):
            self.s.add_wire(a, b)

    def punto(self, x, y):
        self.s.junctions.add((x, y))

    # ── dibujo ───────────────────────────────────────────────────────────
    def bloque(self, titulo, x1, y1, x2, y2):
        self.s.add_rectangle((x1, y1), (x2, y2), stroke_width=0.2, stroke_type="dash")
        self.s.add_text(titulo, (x1 + 2.54, y1 + 2.54), size=2.0, bold=True)

    def externo(self, titulo, x1, y1, x2, y2):
        self.s.add_rectangle((x1, y1), (x2, y2), stroke_width=0.15, stroke_type="dot")
        self.s.add_text(titulo, (x1 + 1.27, y1 + 1.27), size=1.3, italic=True)

    def nota(self, texto, x, y, size=1.4):
        self.s.add_text(texto, (x, y), size=size)

    # ── guardado ─────────────────────────────────────────────────────────
    def guardar(self, path):
        self.s.save(str(path))
        t = path.read_text()
        for ref, nombre, x, y, just, rot in self.campos:
            t = _mover_campo(t, ref, nombre, x, y, just, rot)
        for ref in self.externos:
            i = t.index(f'(property "Reference" "{ref}"')
            ini = t.rfind("\n\t(symbol\n", 0, i)
            blk = t[ini:i].replace("(in_bom yes)", "(in_bom no)").replace("(on_board yes)", "(on_board no)")
            t = t[:ini] + blk + t[i:]
        # Textos sueltos: anclados arriba a la izquierda (vienen centrados)
        t = re.sub(r'(\n\t\(text "(?:[^"\\]|\\.)*"\n(?:\t\t.*\n)*?)\t\t\)\n\t\t\(uuid',
                   lambda m: m.group(1) + '\t\t\t(justify left top)\n\t\t)\n\t\t(uuid', t)
        path.write_text(t)


def _mover_campo(t, ref, nombre, x, y, just, rot):
    i = t.index(f'(property "Reference" "{ref}"')
    ini = t.rfind("\n\t(symbol\n", 0, i)
    fin = t.index("\n\t)\n", i) + 3
    blk = t[ini:fin]
    s = blk.index(f'\t\t(property "{nombre}" ')
    e = blk.index("\n\t\t)\n", s) + 4
    prop = blk[s:e]
    prop = re.sub(r"\(at [^)]*\)", f"(at {x} {y} {rot})", prop, count=1)
    prop = re.sub(r"\n\t\t\t\t\(justify [^)]*\)", "", prop)
    # KiCad suma el ángulo del campo al del símbolo; a 180° da vuelta el texto
    # para que se lea, y con eso invierte izquierda/derecha
    if rot in (90, 270) and just != "center":
        just = "right" if just == "left" else "left"
    if just != "center":
        k = prop.rindex("\n\t\t\t)")
        prop = prop[:k] + f"\n\t\t\t\t(justify {just})" + prop[k:]
    return t[:ini] + blk[:s] + prop + blk[e:] + t[fin:]


# ── bloques comunes ──────────────────────────────────────────────────────

def salida_fuente(h, ps, caps, pos, neg):
    """Salida de una fuente cableada directo a sus capacitores."""
    vp, vn = h.p(ps, 4), h.p(ps, 3)
    arriba = h.p(caps[0], 1)[1]
    abajo = h.p(caps[0], 2)[1]
    xa, xb = vp[0] + 5.08, vp[0] + 2.54
    h.linea(vp, (xa, vp[1]))
    h.linea(vn, (xb, vn[1]), (xb, abajo))
    tope = [(xa, arriba)] + [h.p(c, 1) for c in caps]
    base = [(xb, abajo)] + [h.p(c, 2) for c in caps]
    h.linea(*tope)
    h.linea(*base)
    for x, y in tope[1:-1] + [tope[0]] + base[1:-1] + [base[0]]:
        h.punto(x, y)
    h.linea((xa, arriba), (xa, arriba - G))
    h.linea((xb, abajo), (xb, abajo + G))
    if pos == "+5V":
        h.simbolo(pos, xa, arriba - G, 90)
        h.simbolo(neg, xb, abajo + G, 270)
    else:
        h.label_at(pos, xa, arriba - G, 90)
        h.label_at(neg, xb, abajo + G, 270)


def bloque_220(h):
    h.bloque("Entrada de 220 V y fuentes", 15.24, 15.24, 152.4, 119.38)
    h.part("Connector:Screw_Terminal_01x02", "J1", "220 V~", 30.48, 35.56, fp=FP["AC"])
    h.campo("J1", "Reference", 30.48, 31.75, "center")
    h.campo("J1", "Value", 30.48, 40.64, "center")
    h.lab("J1", 1, "L")
    h.lab("J1", 2, "N")
    h.part("Device:Fuse", "F1", "T1A lento", 45.72, 30.48, rot=90, fp=FP["FUSE"])
    h.lab("F1", 1, "L")
    h.lab("F1", 2, "L_F")
    h.part("Device:Varistor", "RV1", "10D471K", 60.96, 50.8, fp=FP["MOV"])
    h.lab("RV1", 1, "L_F")
    h.lab("RV1", 2, "N")
    h.part("Device:C", "C1", "100nF X2 275V~", 76.2, 50.8, fp=FP["X2"])
    h.lab("C1", 1, "L_F")
    h.lab("C1", 2, "N")
    h.flag("L_F", 25.4, 53.34)
    h.flag("N", 40.64, 53.34)

    h.part("Converter_ACDC:HLK-PM01", "PS1", "HLK-PM01", 106.68, 38.1)
    h.lab("PS1", 1, "L_F")
    h.lab("PS1", 2, "N")
    h.nota("PS1: lógica\n5 V 0,6 A", 96.52, 45.72)
    h.part("Device:C_Polarized", "C2", "100uF 10V", 127.0, 39.37, fp=FP["CP6"])
    h.part("Device:C", "C3", "100nF", 142.24, 39.37, fp=FP["C"])
    salida_fuente(h, "PS1", ("C2", "C3"), "+5V", "GND")

    h.part("Converter_ACDC:HLK-5M05", "PS2", "HLK-5M05", 106.68, 76.2)
    h.lab("PS2", 1, "L_F")
    h.lab("PS2", 2, "N")
    h.nota("PS2: bobinas de\nrelés, 5 V 1 A", 96.52, 83.82)
    h.part("Device:C_Polarized", "C4", "470uF 10V", 127.0, 77.47, fp=FP["CP8"])
    h.part("Device:C", "C5", "100nF", 142.24, 77.47, fp=FP["C"])
    salida_fuente(h, "PS2", ("C4", "C5"), "+5V_REL", "GND_REL")

    h.part("Device:R", "R1", "1k", 25.4, 76.2, fp=FP["R"])
    h.pwr("R1", 1, "+5V")
    h.part("Device:LED", "D2", "Verde", 25.4, 87.63, rot=90, fp=FP["LED"])
    h.linea(h.p("R1", 2), h.p("D2", 2))
    h.pwr("D2", 1, "GND")

    h.nota("Varistor y X2 después del fusible: frenan los picos de la red.\n"
           "PS1 y PS2 son fuentes aisladas: GND_REL NO se une a GND.\n"
           "En el PCB: 6 mm entre el lado de 220 V y el de 5 V (ranura).", 40.64, 99.06)


def bloque_reles(h):
    h.bloque("Módulo PCF8574 y módulo de 8 relés (van por cable)", 15.24, 124.46, 152.4, 254)
    # En la placa: J2 al módulo PCF8574 y J3 al JD-VCC del módulo de relés
    h.part("Connector_Generic:Conn_01x04", "J2", "Módulo PCF8574", 40.64, 152.4, fp=hdr(4))
    h.pwr("J2", 1, "+3V3")
    h.pwr("J2", 2, "GND")
    h.lab("J2", 3, "SDA")
    h.lab("J2", 4, "SCL")
    h.part("Connector_Generic:Conn_01x03", "J3", "Conector JD del módulo", 40.64, 177.8, fp=hdr(3))
    h.lab("J3", 1, "GND_REL")
    h.lab("J3", 2, "+5V_REL")
    h.pwr("J3", 3, "+5V")

    # Fuera de la placa: los dos módulos y los cables entre ellos
    h.externo("fuera de la placa: módulos y cables dupont", 55.88, 134.62, 149.86, 200.66)
    a1 = "A1"
    h.part("PPC_Modulos:Modulo_PCF8574", a1, "Módulo PCF8574 (0x27)", 76.2, 160.02)
    h.externos.append(a1)
    h.pwr(a1, 1, "+3V3")
    h.pwr(a1, 2, "GND")
    h.lab(a1, 3, "SDA")
    h.lab(a1, 4, "SCL")
    for n in (13, 14, 15, 16):
        h.nc(a1, n)
    for i in range(8):
        h.lab(a1, 5 + i, f"IN{i + 1}")
    a3 = "A3"
    h.part("PPC_Modulos:Modulo_8_Reles", a3, "Módulo de 8 relés 5 V", 132.08, 165.1)
    h.externos.append(a3)
    h.nc(a3, 1)
    for i in range(8):
        h.lab(a3, 2 + i, f"IN{i + 1}")
    h.nc(a3, 10)
    h.lab(a3, 11, "GND_REL")
    h.lab(a3, 12, "+5V_REL")
    h.pwr(a3, 13, "+5V")

    h.nota("J2 -> entrada del módulo PCF8574 (VCC·GND·SDA·SCL), a 3,3 V. Sus P0…P7\n"
           "van con duponts a IN1…IN8 del módulo de relés (P0 = IN1).\n"
           "J3 -> conector JD del módulo (GND·JD-VCC·VCC), SACANDO el jumper\n"
           "VCC–JD-VCC: bobinas en +5V_REL y entradas (optos) en +5V de la lógica.\n"
           "VCC y GND del conector de entradas: SIN conectar (el opto aísla).\n"
           "Salida en bajo = relé prendido. En alto (3,3 V) no alcanza para el LED\n"
           "del opto: el LED del canal apagado tiene que quedar totalmente apagado.\n"
           "PCF8574: jumpers A0–A2 a VCC = 0x27 (env ppc-riego).", 20.32, 212.09)


def bloque_i2c(h, x0, y0):
    h.bloque("Bus I²C (todo a 3,3 V) y pantalla", x0, y0, x0 + 114.3, y0 + 99.06)
    for i, (net, r) in enumerate((("SDA", "R2"), ("SCL", "R3"))):
        h.part("Device:R", r, "4k7", x0 + 27.94 + i * 45.72, y0 + 50.8, fp=FP["R"])
        h.pwr(r, 1, "+3V3")
        h.lab(r, 2, net)
    h.nota("Sin adaptador de nivel: todo el bus va a 3,3 V. El micro y la pantalla,\n"
           "el módulo PCF8574 (J2, alimentado a 3,3 V) y el Tiny RTC (J9, a 5 V\n"
           "pero SIN sus pull-ups). Pull-ups: R2/R3 + las 10k del PCF8574.", x0 + 5.08, y0 + 8.89)
    h.part("Connector_Generic:Conn_01x04", "J7", "Pantalla OLED", x0 + 99.06, y0 + 73.66, fp=hdr(4))
    h.pwr("J7", 1, "+3V3")
    h.pwr("J7", 2, "GND")
    h.lab("J7", 3, "SCL")
    h.lab("J7", 4, "SDA")
    h.nota("OLED DIYmall 0,96\" (0x3C):\nVCC·GND·SCL·SDA.", x0 + 66.04, y0 + 86.36)


def bloque_rtc(h, x0, y0):
    h.bloque("Reloj: módulo Tiny RTC (va por cable)", x0, y0, x0 + 132.08, y0 + 73.66)
    h.part("Connector_Generic:Conn_01x04", "J9", "Reloj (Tiny RTC)", x0 + 30.48, y0 + 30.48, fp=hdr(4))
    h.lab("J9", 1, "SDA")
    h.lab("J9", 2, "SCL")
    h.pwr("J9", 3, "GND")
    h.pwr("J9", 4, "+5V")
    h.externo("fuera de la placa", x0 + 50.8, y0 + 12.7, x0 + 109.22, y0 + 45.72)
    a2 = "A2"
    h.part("PPC_Modulos:Tiny_RTC", a2, "Tiny RTC DS1307 (0x68)", x0 + 83.82, y0 + 30.48)
    h.externos.append(a2)
    h.pwr(a2, 1, "GND")
    h.pwr(a2, 2, "+5V")
    h.lab(a2, 3, "SDA")
    h.lab(a2, 4, "SCL")
    h.nc(a2, 5)
    h.nota("El DS1307 necesita 5 V, pero el bus es de 3,3 V: hay que SACARLE al\n"
           "módulo sus dos pull-ups de SDA y SCL (a VCC), si no suben el bus a 5 V.\n"
           "Sin ellas lee bien 3,3 V (VIH 2,2 V). Con pila CR2032 sacarle D1.\n"
           "Usa el mismo driver DS1307 del firmware. EEPROM 24C32 en 0x50.", x0 + 5.08, y0 + 50.8)


def bloque_sensores(h, x0, y0):
    h.bloque("Sensores (pull-up de 4k7 y 100 Ω en serie)", x0, y0, x0 + 132.08, y0 + 124.46)
    h.nota("Lo mínimo por sensor: la pull-up de 4k7 a\n"
           "+3V3 (obligatoria) y 100 Ω en serie, que\n"
           "limita los picos que entran por el cable.\n"
           "D7 + R10 + C10: sólo con el caudalímetro\n"
           "(su salida de 5 V no llega al micro).", x0 + 2.54, y0 + 7.62)
    xj = x0 + 121.92           # conectores
    xp = x0 + 76.2             # pull-ups
    xr = x0 + 55.88            # resistencias en serie
    xl = x0 + 93.98            # etiqueta de la red del lado del cable
    for j, nombre, net, rs, rp, y in (("J4", "DHT22", "DHT22", "R6", "R7", y0 + 25.4),
                                      ("J5", "DS18B20", "DS18B20", "R8", "R9", y0 + 53.34)):
        h.part("Connector_Generic:Conn_01x03", j, nombre, xj, y, fp=FP["XH3"])
        h.pwr(j, 1, "+3V3")
        h.pwr(j, 3, "GND")
        h.part("Device:R", rs, "100", xr, y, rot=90, fp=FP["R"])
        h.lab(rs, 1, net)
        h.part("Device:R", rp, "4k7", xp, y - 6.35, fp=FP["R"])
        h.pwr(rp, 1, "+3V3")
        h.linea(h.p(rs, 2), (xp, y), (xl, y), h.p(j, 2))
        h.linea(h.p(rp, 2), (xp, y))
        h.punto(xp, y)
        h.s._labels.add(f"{net}_EXT", (xl, y), rotation=0, justify_h="left", justify_v="bottom")
        h.s._sync_labels_to_data()

    y = y0 + 81.28
    h.part("Connector_Generic:Conn_01x03", "J6", "Caudalímetro YF-S201", xj, y, fp=FP["XH3"])
    h.campo("J6", "Value", xj - 10.16, y + 7.62, "center")
    h.pwr("J6", 1, "+5V")
    h.pwr("J6", 3, "GND")
    h.part("Device:D", "D7", "1N4148", xr, y, rot=180, fp=FP_LIB["Diode:1N4148"])
    h.campo("D7", "Reference", xr, y - 2.79, "center", rot=0)   # girado 180: textos derechos
    h.campo("D7", "Value", xr, y + 2.79, "center", rot=0)
    h.lab("D7", 2, "CAUDAL")
    h.linea(h.p("D7", 1), (xl, y), h.p("J6", 2))
    h.s._labels.add("CAUDAL_5V", (xl, y), rotation=0, justify_h="left", justify_v="bottom")
    h.s._sync_labels_to_data()
    h.part("Device:R", "R10", "10k", x0 + 7.62, y + 7.62, fp=FP["R"])
    h.pwr("R10", 1, "+3V3")
    h.lab("R10", 2, "CAUDAL")
    h.part("Device:C", "C10", "1nF", x0 + 20.32, y + 7.62, fp=FP["C"])
    h.lab("C10", 1, "CAUDAL")
    h.pwr("C10", 2, "GND")



def bloque_notas(h, x0, y0, extra):
    h.bloque("Notas", x0, y0, x0 + 132.08, y0 + 29.21)
    h.nota("- Cada carga de 220 V (válvula, bomba, ventilador) lleva en sus bornes\n"
           "  un snubber (100 Ω 1 W + 100 nF X2) y un varistor 10D471K. Van fuera\n"
           "  de esta placa, lo más cerca posible de la carga.\n"
           "- Cables de sensores lejos de los cables de 220 V.\n" + extra,
           x0 + 2.54, y0 + 7.62, 1.3)


def bloque_micro_nodemcu(h, x0, y0):
    h.bloque("Microcontrolador: NodeMCU v3 LoLin (enchufable)", x0, y0, x0 + 114.3, y0 + 134.62)
    h.part("PPC_Modulos:NodeMCU_v3_LoLin", "U1", "NodeMCU v3 LoLin", x0 + 57.15, y0 + 58.42)
    h.lab("U1", 1, "A0")
    for n in (2, 10, 14, 22, 29):
        h.pwr("U1", n, "GND")
    for n in (3, 4, 5, 6, 7, 8, 9, 12, 13, 19, 26, 27, 28):
        h.nc("U1", n)
    for n in (11, 21, 30):
        h.pwr("U1", n, "+3V3")
    h.lab("U1", 15, "VIN")
    h.lab("U1", 16, "GPIO16")
    h.lab("U1", 17, "SCL")
    h.lab("U1", 18, "SDA")
    h.lab("U1", 20, "DS18B20")
    h.lab("U1", 23, "DHT22")
    h.lab("U1", 24, "CAUDAL")
    h.lab("U1", 25, "GPIO13")

    h.part("Diode:SS14", "D1", "SS14", x0 + 30.48, y0 + 99.06)
    h.lab("D1", 1, "VIN")
    h.pwr("D1", 2, "+5V")
    h.flag("VIN", x0 + 12.7, y0 + 93.98)

    h.part("Connector_Generic:Conn_01x05", "J8", "Pines libres", x0 + 101.6, y0 + 99.06, fp=hdr(5))
    h.pwr("J8", 1, "+3V3")
    h.lab("J8", 2, "GPIO13")
    h.lab("J8", 3, "GPIO16")
    h.lab("J8", 4, "A0")
    h.pwr("J8", 5, "GND")

    h.nota("D1: la placa alimenta al NodeMCU por VIN, pero el USB no alimenta\n"
           "la placa. 3V3 sale del regulador del NodeMCU. VU (5 V del USB) sin usar.\n"
           "Sin usar: D3/GPIO0 y D8/GPIO15 (arranque), RX/TX (USB).", x0 + 2.54, y0 + 114.3)


def bloque_micro_c3(h, x0, y0):
    h.bloque("Microcontrolador: ESP32-C3 SuperMini (enchufable)", x0, y0, x0 + 114.3, y0 + 134.62)
    h.part("PPC_Modulos:ESP32-C3_SuperMini", "U1", "ESP32-C3 SuperMini", x0 + 57.15, y0 + 45.72)
    h.lab("U1", 1, "VIN")
    h.pwr("U1", 2, "GND")
    h.pwr("U1", 3, "+3V3")
    h.lab("U1", 4, "DS18B20")
    h.lab("U1", 5, "DHT22")
    h.nc("U1", 6)
    h.lab("U1", 7, "GPIO1")
    h.lab("U1", 8, "GPIO0")
    h.lab("U1", 9, "CAUDAL")
    h.lab("U1", 10, "SDA")
    h.lab("U1", 11, "SCL")
    h.nc("U1", 12)
    h.nc("U1", 13)
    h.lab("U1", 14, "GPIO10")
    h.lab("U1", 15, "GPIO20")
    h.lab("U1", 16, "GPIO21")

    h.part("Diode:SS14", "D1", "SS14", x0 + 30.48, y0 + 86.36)
    h.lab("D1", 1, "VIN")
    h.pwr("D1", 2, "+5V")
    h.flag("VIN", x0 + 12.7, y0 + 81.28)

    h.part("Connector_Generic:Conn_01x07", "J8", "Pines libres", x0 + 101.6, y0 + 91.44, fp=hdr(7))
    h.pwr("J8", 1, "+3V3")
    h.lab("J8", 2, "GPIO0")
    h.lab("J8", 3, "GPIO1")
    h.lab("J8", 4, "GPIO10")
    h.lab("J8", 5, "GPIO20")
    h.lab("J8", 6, "GPIO21")
    h.pwr("J8", 7, "GND")

    h.nota("D1 es obligatorio: el pin 5V de la SuperMini es el mismo 5V del USB.\n"
           "Sin el diodo, la placa empujaría 5 V a la compu por el cable.\n"
           "Sin usar: GPIO2, GPIO8 (LED) y GPIO9 (BOOT), pines de arranque.\n"
           "GPIO20/21 quedan libres: el USB de la C3 es nativo.", x0 + 2.54, y0 + 111.76)


def armar(nombre, titulo, micro, comentarios, extra_notas):
    h = Hoja(titulo, "A (borrador)", comentarios)
    bloque_220(h)
    bloque_reles(h)
    micro(h, 154.94, 15.24)
    bloque_i2c(h, 154.94, 154.94)
    bloque_rtc(h, 274.32, 15.24)
    bloque_sensores(h, 274.32, 93.98)
    bloque_notas(h, 274.32, 222.25, extra_notas)
    carpeta = HW / nombre
    carpeta.mkdir(exist_ok=True)
    h.guardar(carpeta / f"{nombre}.kicad_sch")
    (carpeta / "sym-lib-table").write_text(
        '(sym_lib_table\n  (version 7)\n'
        '  (lib (name "PPC_Modulos")(type "KiCad")(uri "${KIPRJMOD}/../lib/PPC_Modulos.kicad_sym")'
        '(options "")(descr "NodeMCU v3 LoLin y ESP32-C3 SuperMini"))\n)\n')
    pro = carpeta / f"{nombre}.kicad_pro"
    if not pro.exists():
        pro.write_text(json.dumps({"meta": {"filename": pro.name, "version": 3},
                                   "schematic": {"legacy_lib_dir": "", "legacy_lib_list": []},
                                   "sheets": [], "text_variables": {}}, indent=2) + "\n")
    print("ok", carpeta / f"{nombre}.kicad_sch")


# En el rótulo, el comentario de número más alto queda arriba
PINES_NODEMCU = {3: "I²C: SDA D2 (GPIO4), SCL D1 (GPIO5) · DHT22 D5 (GPIO14) · DS18B20 D4 (GPIO2)",
                 2: "Caudalímetro D6 (GPIO12) · libres D7 (GPIO13), D0 (GPIO16), A0",
                 1: "Firmware: env ppc-riego (PCF8574 0x27, relés por LOW, RTC DS1307)"}
PINES_C3 = {3: "I²C: SDA GPIO6, SCL GPIO7 · DHT22 GPIO3 · DS18B20 GPIO4",
            2: "Caudalímetro GPIO5 · libres GPIO0, 1, 10, 20, 21",
            1: "Firmware: falta el port a ESP32-C3"}

if __name__ == "__main__":
    que = sys.argv[1:] or ["nodemcu", "c3"]
    if "nodemcu" in que:
        armar("riego-nodemcu", "PPC Riego — NodeMCU v3", bloque_micro_nodemcu, PINES_NODEMCU,
              "- El caudalímetro todavía no tiene código en el firmware.\n")
    if "c3" in que:
        armar("riego-c3", "PPC Riego — ESP32-C3 SuperMini", bloque_micro_c3, PINES_C3,
              "- El firmware todavía no corre en la C3: hay que portarlo.\n")
