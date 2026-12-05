"""Genera hardware/lib/PPC_Modulos.kicad_sym: los módulos que se enchufan en
las placas (NodeMCU v3 LoLin y ESP32-C3 SuperMini), dibujados con los pines en
el mismo orden que en la placa vista desde arriba."""
from pathlib import Path

# (número, nombre, tipo) por columna, de arriba (antena / USB) hacia abajo
NODEMCU_IZQ = [
    (1, "A0", "input"), (2, "GND", "power_in"), (3, "VU", "power_out"),
    (4, "SD3", "bidirectional"), (5, "SD2", "bidirectional"), (6, "SD1", "bidirectional"),
    (7, "CMD", "bidirectional"), (8, "SD0", "bidirectional"), (9, "CLK", "bidirectional"),
    (10, "GND", "power_in"), (11, "3V3", "power_out"), (12, "EN", "input"),
    (13, "RST", "input"), (14, "GND", "power_in"), (15, "VIN", "power_in"),
]
NODEMCU_DER = [
    (16, "D0/GPIO16", "bidirectional"), (17, "D1/GPIO5", "bidirectional"),
    (18, "D2/GPIO4", "bidirectional"), (19, "D3/GPIO0", "bidirectional"),
    (20, "D4/GPIO2", "bidirectional"), (21, "3V3", "passive"), (22, "GND", "power_in"),
    (23, "D5/GPIO14", "bidirectional"), (24, "D6/GPIO12", "bidirectional"),
    (25, "D7/GPIO13", "bidirectional"), (26, "D8/GPIO15", "bidirectional"),
    (27, "RX/GPIO3", "bidirectional"), (28, "TX/GPIO1", "bidirectional"),
    (29, "GND", "power_in"), (30, "3V3", "passive"),
]
# SuperMini con el USB-C arriba: izquierda GPIO5..21, derecha 5V..GPIO0
C3_IZQ = [
    (9, "GPIO5", "bidirectional"), (10, "GPIO6", "bidirectional"),
    (11, "GPIO7", "bidirectional"), (12, "GPIO8/LED", "bidirectional"),
    (13, "GPIO9/BOOT", "bidirectional"), (14, "GPIO10", "bidirectional"),
    (15, "GPIO20/RX", "bidirectional"), (16, "GPIO21/TX", "bidirectional"),
]
C3_DER = [
    (1, "5V", "power_in"), (2, "GND", "power_in"), (3, "3V3", "power_out"),
    (4, "GPIO4", "bidirectional"), (5, "GPIO3", "bidirectional"),
    (6, "GPIO2", "bidirectional"), (7, "GPIO1", "bidirectional"),
    (8, "GPIO0", "bidirectional"),
]


def fmt(v):
    return f"{v:.2f}".rstrip("0").rstrip(".") if v != int(v) else str(int(v))


def prop(name, value, x, y, hide=False):
    h = "\n\t\t\t\t(hide yes)" if hide else ""
    return (f'\t\t(property "{name}" "{value}"\n\t\t\t(at {fmt(x)} {fmt(y)} 0)\n'
            f'\t\t\t(effects\n\t\t\t\t(font\n\t\t\t\t\t(size 1.27 1.27)\n\t\t\t\t){h}\n\t\t\t)\n\t\t)\n')


def pin(num, name, kind, x, y, angle):
    return (f'\t\t\t(pin {kind} line\n\t\t\t\t(at {fmt(x)} {fmt(y)} {angle})\n\t\t\t\t(length 2.54)\n'
            f'\t\t\t\t(name "{name}"\n\t\t\t\t\t(effects\n\t\t\t\t\t\t(font\n\t\t\t\t\t\t\t(size 1.27 1.27)\n\t\t\t\t\t\t)\n\t\t\t\t\t)\n\t\t\t\t)\n'
            f'\t\t\t\t(number "{num}"\n\t\t\t\t\t(effects\n\t\t\t\t\t\t(font\n\t\t\t\t\t\t\t(size 1.27 1.27)\n\t\t\t\t\t\t)\n\t\t\t\t\t)\n\t\t\t\t)\n\t\t\t)\n')


def symbol(name, ref, value, desc, izq, der, half_w, top_y, keywords):
    rows = max(len(izq), len(der))
    bottom_y = top_y - 2.54 * (rows - 1)
    body_top, body_bottom = top_y + 2.54, bottom_y - 2.54
    out = [f'\t(symbol "{name}"\n\t\t(pin_names\n\t\t\t(offset 1.016)\n\t\t)\n'
           '\t\t(exclude_from_sim no)\n\t\t(in_bom yes)\n\t\t(on_board yes)\n']
    out.append(prop("Reference", ref, 0, body_top + 1.27))
    out.append(prop("Value", value, 0, body_bottom - 1.27))
    out.append(prop("Footprint", "", 0, 0, True))
    out.append(prop("Datasheet", "~", 0, 0, True))
    out.append(prop("Description", desc, 0, 0, True))
    out.append(prop("ki_keywords", keywords, 0, 0, True))
    out.append(f'\t\t(symbol "{name}_0_1"\n\t\t\t(rectangle\n\t\t\t\t(start {fmt(-half_w)} {fmt(body_top)})\n'
               f'\t\t\t\t(end {fmt(half_w)} {fmt(body_bottom)})\n\t\t\t\t(stroke\n\t\t\t\t\t(width 0.254)\n\t\t\t\t\t(type default)\n\t\t\t\t)\n'
               '\t\t\t\t(fill\n\t\t\t\t\t(type background)\n\t\t\t\t)\n\t\t\t)\n\t\t)\n')
    out.append(f'\t\t(symbol "{name}_1_1"\n')
    for i, (n, nm, k) in enumerate(izq):
        out.append(pin(n, nm, k, -half_w - 2.54, top_y - 2.54 * i, 0))
    for i, (n, nm, k) in enumerate(der):
        out.append(pin(n, nm, k, half_w + 2.54, top_y - 2.54 * i, 180))
    out.append('\t\t)\n\t\t(embedded_fonts no)\n\t)\n')
    return "".join(out)


lib = ['(kicad_symbol_lib\n\t(version 20241209)\n\t(generator "ppc_gen_simbolos")\n\t(generator_version "9.0")\n']
lib.append(symbol("NodeMCU_v3_LoLin", "U", "NodeMCU v3 LoLin",
                  "Placa NodeMCU v3 (LoLin, CH340), ESP8266. Dos tiras de 15 pines a 27,94 mm. Pines en orden físico, antena arriba, vista de arriba.",
                  NODEMCU_IZQ, NODEMCU_DER, 10.16, 17.78, "ESP8266 NodeMCU LoLin modulo"))
lib.append(symbol("ESP32-C3_SuperMini", "U", "ESP32-C3 SuperMini",
                  "Placa ESP32-C3 SuperMini, dos tiras de 8 pines. Pines en orden físico, USB-C arriba, vista de arriba. El pin 5V va directo al 5V del USB.",
                  C3_IZQ, C3_DER, 10.16, 7.62, "ESP32-C3 SuperMini modulo"))
# Módulos que van por cable (en el esquema se marcan "fuera de la placa")
PCF_IZQ = [(1, "VCC", "passive"), (2, "GND", "passive"), (3, "SDA", "passive"), (4, "SCL", "passive"),
           (13, "VCC(sal)", "passive"), (14, "GND(sal)", "passive"),
           (15, "SDA(sal)", "passive"), (16, "SCL(sal)", "passive")]
PCF_DER = [(5 + i, f"P{i}", "passive") for i in range(8)]
RTC_IZQ = [(1, "GND", "passive"), (2, "VCC", "passive"), (3, "SDA", "passive"), (4, "SCL", "passive"),
           (5, "DS", "passive")]
RELES_IZQ = ([(1, "GND", "passive")] + [(2 + i, f"IN{i + 1}", "passive") for i in range(8)]
             + [(10, "VCC", "passive"), (11, "GND(JD)", "passive"), (12, "JD-VCC", "passive"),
                (13, "VCC(JD)", "passive")])
lib.append(symbol("Modulo_PCF8574", "A", "Módulo PCF8574",
                  "Módulo azul PCF8574 de 8 salidas: entrada VCC·GND·SDA·SCL en ángulo, tira P0-P7, "
                  "jumpers A0-A2 y conector de salida para encadenar (mismas señales que la entrada).",
                  PCF_IZQ, PCF_DER, 10.16, 8.89, "PCF8574 modulo I2C expansor"))
lib.append(symbol("Tiny_RTC", "A", "Tiny RTC (DS1307)",
                  "Módulo Tiny RTC: DS1307 + 24C32, pila LIR2032 atrás, pull-ups de 3,3k a VCC y diodo de carga D1. "
                  "Tira soldada GND·VCC·SDA·SCL (DS sin pin).",
                  RTC_IZQ, [], 7.62, 5.08, "DS1307 RTC modulo"))
lib.append(symbol("Modulo_8_Reles", "A", "Módulo de 8 relés 5 V",
                  "Placa de 8 relés con optoacoplador (activos por LOW). GND y GND (JD) están unidos en el módulo; "
                  "VCC y VCC (JD) también. Sin el jumper VCC-JD-VCC, las bobinas van por JD-VCC.",
                  RELES_IZQ, [], 10.16, 15.24, "rele modulo optoacoplador"))
lib.append(")\n")
Path(__file__).with_name("PPC_Modulos.kicad_sym").write_text("".join(lib))
print("ok")
