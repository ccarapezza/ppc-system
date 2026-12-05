# Placas de riego (esquemas, revisión A borrador)

Dos variantes con el mismo circuito; sólo cambia el microcontrolador, que va
enchufado:

| Carpeta | Micro | Firmware |
|---|---|---|
| `riego-nodemcu/` | NodeMCU v3 LoLin (la ancha, tiras a 27,94 mm) | env `ppc-riego` tal cual |
| `riego-c3/` | ESP32-C3 SuperMini | falta portarlo a ESP32-C3 |

Cada carpeta tiene:
- el proyecto de KiCad 9;
- la lista de materiales (`*-materiales.csv`);
- el PDF:
  1. la **lámina ilustrada**, con los módulos dibujados como son, cables de
     colores, módulo de relés y cargas con su snubber;
  2. el **esquema eléctrico**, que es el que manda;
  3. mientras dure el armado de prueba, una página con lo que cambia (ver abajo).

Todavía no hay PCB.

## Qué lleva

- **Entrada de 220 V**: fusible lento T1A, varistor 10D471K y capacitor X2 de
  100 nF, y después **dos fuentes aisladas**: PS1 (HLK-PM01) para la lógica y PS2
  (HLK-5M05) sólo para las bobinas del módulo de relés.
- **Tus módulos, por cable** (en el esquema figuran como A1–A3, "fuera de la placa"):
  - **Módulo PCF8574 azul** en J2 (VCC·GND·SDA·SCL, como su entrada), alimentado
    a **3,3 V**. Sus P0–P7 van con duponts a IN1–IN8 del módulo de relés.
    Jumpers A0–A2 a VCC = 0x27.
  - **Tiny RTC (DS1307)** en J9 (SDA·SCL·GND·VCC), a 5 V porque el DS1307 lo
    necesita, pero **sin sus dos pull-ups de SDA y SCL**, que subirían el bus a 5 V.
    Sin ellas lee bien los 3,3 V. Con CR2032 hay que sacarle el diodo D1.
  - **Módulo de 8 relés**: J3 de 3 pines al conector JD del módulo (1 GND, 2 JD-VCC,
    3 VCC), **sin el jumper VCC–JD-VCC**. Las bobinas van a +5V_REL, y las entradas
    (los optos) al +5V de la lógica. El VCC y el GND del conector de entradas quedan
    sin conectar: así el optoacoplador aísla de verdad.
    - Una salida del PCF en bajo prende el relé.
    - En alto (3,3 V) no alcanza para prender el LED del opto, así que el relé
      queda apagado. Por eso el LED de un canal apagado tiene que quedar totalmente apagado.
- **Bus I²C todo a 3,3 V, sin adaptador de nivel**: micro, pantalla, PCF8574 y
  reloj. Pull-ups: R2/R3 (4k7) más las 10k del módulo PCF8574.
- **Sensores**: DHT22, DS18B20 y caudalímetro YF-S201.
  - DHT22 y DS18B20 llevan sólo dos resistencias cada uno: la pull-up de 4,7 kΩ
    a +3V3 (obligatoria) y 100 Ω en serie hacia el micro, que limita los picos
    que entran por el cable. Sin diodos: con cables cortos y lejos de los 220 V
    no hacen falta.
  - El caudalímetro va a 5 V y entra por un **1N4148** (D7) con pull-up R10 de
    10 kΩ a 3,3 V.
    - El sensor sólo puede bajar la línea, y el alto lo pone R10, así que sus 5 V
      no llegan al micro.
    - Sirve tanto si la salida es de 5 V como si es de colector abierto.
- Conector de pantalla (J7: VCC·GND·SCL·SDA, como la OLED DIYmall) y una tira con
  los pines libres.

Las cargas de 220 V (válvulas, bomba, ventilador) llevan en sus bornes un
snubber (100 Ω + 100 nF X2) y un varistor. Esos componentes no van en estas placas.

## Armado de prueba (4/12/2026)

La primera placa se arma con lo que se consiguió. El diseño no cambia: en la
lámina lo que cambia está en naranja, y el detalle está en
`prueba/armado-prueba.html`, la página 3 del PDF. El bus a 3,3 V ya es parte
del diseño.

| Parte | Diseño | Prueba |
|---|---|---|
| Fuentes | HLK-PM01 (lógica) + HLK-5M05 (bobinas) | una fuente de 5 V externa: un par de cables a +5V/GND de la placa y otro a J3 |
| Entrada de 220 V | J1, F1 T1A lento, RV1 10D471K, C1 X2 100 nF 275 V~ | sin montar |
| Snubbers | 100 Ω 1 W + **X2 100 nF 275 V~** en cada carga | K3 bomba: X2 0,68 µF (gris, GS-L); K1: X2 0,47 µF (amarillo, JWC), los dos rescatados de fuentes viejas; K2 y K4 sin conectar hasta tener los de 100 nF |
| Fusible de cargas | 5×20 T3A lento | sin fusible: no dejar la prueba sola |

Los X2 de 0,47 y 0,68 µF sirven en los bornes de la carga porque la carga los
descarga. Como C1 de la placa, sólo con resistencia de descarga (2 × 470 kΩ en
serie). Ninguno de los dos marcó resistencia de descarga propia.

Al terminar la prueba: borrar `prueba/armado-prueba.html`, poner `PRUEBA = None`
en `lamina/lamina.py` y correr `armar_pdf.sh`.

## Pines

| Función | NodeMCU | ESP32-C3 |
|---|---|---|
| I²C SDA / SCL | D2 (GPIO4) / D1 (GPIO5) | GPIO6 / GPIO7 |
| DHT22 | D5 (GPIO14) | GPIO3 |
| DS18B20 | D4 (GPIO2) | GPIO4 |
| Caudalímetro | D6 (GPIO12) | GPIO5 |
| Libres | D7 (GPIO13), D0 (GPIO16), A0 | GPIO0, 1, 10, 20, 21 |

## Cómo se generan

```sh
python3 hardware/lib/gen_simbolos.py                      # símbolos NodeMCU y SuperMini
~/.local/mcp-kicad/bin/python -I hardware/gen_esquemas.py # esquemas de KiCad
hardware/armar_pdf.sh                                     # lámina (SVG) + PDF de 2 páginas
```

- **`gen_esquemas.py`** rearma los `.kicad_sch` desde cero. Si se editan a mano
  en KiCad, no hay que volver a correrlo.
- **`armar_pdf.sh`** regenera la lámina con `lamina/lamina.py` y exporta el
  esquema tal como está. Necesita Inkscape, kicad-cli y pdfunite, y Chrome
  (headless) para la página del armado de prueba, si existe.
- **La lámina ilustrada** (`lamina/partes.py` tiene los dibujos) se escribió a
  mano en coordenadas: si cambia el circuito, hay que acompañar el cambio ahí.
