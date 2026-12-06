# Riego por pulsos — especificación (firmware 1.4.0)

Primera versión del sistema de riego. Alcance acordado el 6/12/2026:

- Riego en el **canal 1** (electroválvula 1, salida 0). El pulso maneja sólo esa salida; la bomba no participa.
- Pulsos **disparados a mano**. Los pulsos programados por horario quedan para la versión siguiente.
- La cantidad se carga **por gotero** (por planta). Goteros de 4 L/h por defecto.
- Placa: `ppc-riego-c3`. Las demás placas no cambian.

## 1. Qué es un pulso

Un pulso abre la válvula del canal durante un tiempo y la cierra solo. Se puede pedir de dos formas, y la pantalla muestra siempre las dos:

| Se carga | Se calcula |
|---|---|
| Cantidad por planta (mL) | Tiempo = mL × 3,6 / caudal del gotero (L/h) |
| Tiempo (min y s) | Cantidad por planta = s × caudal / 3,6 |

Con goteros de 4 L/h: 250 mL son 3 min 45 s; 1 minuto son 67 mL. El total del canal es la cantidad por planta por el número de goteros.

La cantidad es **estimada**: sale del caudal nominal del gotero, no de un caudalímetro.

### Ajustes del canal

Se guardan en la placa (`/irrigation.json`), así el portal, la página de la placa y la pantalla usan los mismos:

| Ajuste | Por defecto | Rango |
|---|---|---|
| Caudal del gotero | 4 L/h | 0,1 a 100 L/h |
| Goteros del canal | 1 | 1 a 1000 |

El caudal y los goteros se ven en la pantalla del canal, al lado del botón de regar, y se editan ahí.

## 2. Reglas del pulso

La cuenta la lleva **la placa**. Una vez disparado, el pulso termina aunque se caiga el Wi-Fi o la nube.

- Duración: de 1 s a **60 min**. Más que eso se rechaza.
- Un pulso por vez. Con uno en curso, otro pedido se rechaza.
- Si la salida ya está encendida a mano, el pulso se rechaza: hay que apagarla primero. Así nunca queda guardado "encendida" para una válvula que debería haberse cerrado.
- **Cortar**: el pedido de corte cierra la válvula en el momento.
- Si durante el pulso alguien apaga la salida por otro lado (el interruptor de "Salidas", un horario), el pulso termina ahí y queda anotado como interrumpido.
- El estado "abierta" del pulso **no se guarda**: si la placa se reinicia en medio de un pulso, arranca con la válvula cerrada y el pulso queda anotado como cortado por reinicio.

### Seguridad

1. **Tope de 60 min** por pulso.
2. **Guardián**: un temporizador del sistema, independiente del programa principal, cierra la válvula 2 s después del fin previsto si sigue abierta. Cubre el caso de que el programa esté trabado en la red justo cuando toca cerrar.
3. **Reinicio = válvula cerrada.**
4. Mientras hay un pulso en curso la placa **no instala actualizaciones**: una actualización reinicia la placa y cortaría el riego.

No cubre un cuelgue total del micro con la válvula abierta; ahí actúa el watchdog del propio chip, que reinicia la placa (y el reinicio cierra la válvula).

### Resultado del último pulso

La placa recuerda el último: cuánto se pidió, cuánto regó de verdad y cómo terminó.

| Resultado | Significa |
|---|---|
| `ok` | Terminó el tiempo pedido |
| `stopped` | Lo cortaron con "Cortar riego" |
| `interrupted` | Apagaron la salida por otro lado |
| `guard` | Lo cerró el guardián |
| `restart` | La placa se reinició en medio |

## 3. Interfaces

### 3.1 Página de la placa (HTTP local)

| Pedido | Parámetros | Respuesta |
|---|---|---|
| `GET /irrigation` | — | estado (ver abajo) |
| `POST /irrigation/start` | `seconds` **o** `ml` (por planta) | `success`, `message`, estado |
| `POST /irrigation/stop` | — | `success`, estado |
| `POST /irrigation/config` | `lph`, `drippers` (los que cambien) | `success`, estado |

Estado:

```json
{"channel":0,"active":true,"total":225,"remaining":180,"elapsed":45,
 "lph":4,"drippers":6,"maxSeconds":3600,
 "last":{"planned":225,"elapsed":225,"result":"ok","at":1796565731}}
```

`total`, `remaining` y `elapsed` en segundos (0 sin pulso). `last.at` es la hora de inicio (época Unix); falta si la placa no tenía la hora.

### 3.2 Nube (MQTT)

Órdenes, en `devices/<MAC>/control`:

```json
{"type":"irrigation","channel":0,"seconds":225}
{"type":"irrigation","channel":0,"ml":250}
{"type":"irrigation","channel":0,"seconds":0}
{"type":"irrigation_config","channel":0,"lph":4}
{"type":"irrigation_config","channel":0,"drippers":6}
```

`seconds: 0` corta el pulso. La placa responde publicando su estado en `devices/<MAC>/info`, dentro de `"irrigation"`, con el mismo contenido que el estado HTTP. Lo publica al cambiar algo, cada 5 s mientras riega y junto con el resto de la información periódica.

### 3.3 OpenRemote

Atributos nuevos de la placa (los crea `provision_device.py --irrigation`):

| Atributo | Lee | Escribe |
|---|---|---|
| `irrigation0Seconds` | segundos del pulso en curso (0 = sin pulso) | arranca un pulso de N segundos; 0 lo corta |
| `irrigation0Ml` | — | arranca un pulso de N mL por planta |
| `irrigation0Remaining` | segundos que faltan | — |
| `irrigation0Lph` | caudal del gotero | lo cambia |
| `irrigation0Drippers` | goteros del canal | los cambia |
| `irrigation0LastPlanned`, `irrigation0LastElapsed`, `irrigation0LastResult`, `irrigation0LastAt` | último pulso | — |

El portal sabe que una placa tiene riego porque tiene el atributo `irrigation0Seconds`.

### 3.4 Portal

En el detalle de la placa, un panel **Riego · canal 1** arriba de "Salidas":

- **En reposo**: selector "Por cantidad / Por tiempo", el valor, y debajo la conversión ("250 mL por planta = 3 min 45 s · 1,5 L en total"). Línea "Goteros de 4 L/h × 6" con "Cambiar". Botón **Regar**. Pulsos de más de 10 minutos piden confirmación.
- **Regando**: cuenta regresiva, barra de avance, "150 de 250 mL por planta" y botón **Cortar riego**.
- **Último riego**: cuándo, cuánto y cómo terminó.
- Sin conexión no se puede regar ni cortar desde el portal (el pulso en curso termina igual).
- Con la salida del canal encendida a mano, "Regar" queda deshabilitado y lo explica.
- La orden se da por perdida si la placa no la confirma en 12 s.

Mientras la página de la placa está abierta, la placa pausa la nube (comportamiento de siempre): en ese rato el portal la ve sin conexión, aunque el riego siga.

### 3.5 Página de la placa

En Inicio, una tarjeta **Riego** con lo mismo que el panel del portal. La página se sirve desde la memoria de la placa, que la actualización remota no toca: en una placa ya instalada aparece recién cuando se la graba por USB.

### 3.6 Pantalla OLED

Mientras hay un pulso, la pantalla deja el carrusel y muestra el riego: tiempo que falta y cantidad regada sobre la pedida. Al terminar vuelve al carrusel.

## 4. Fuera de alcance en 1.4

- Pulsos programados y series de pulsos.
- Riego en el canal 2, manejo de la bomba.
- Caudalímetro (medir en vez de estimar).
- Acumulado diario e historial de riegos en el portal (OpenRemote ya guarda el historial de los atributos).
- Módulo de riego en las placas ESP8266.

## 5. Criterios de aceptación

1. Pruebas en PC del núcleo: conversión, arranque, corte, fin, tope, rechazo con pulso en curso o salida encendida, interrupción, guardián.
2. En el C3 de pruebas: un pulso por HTTP y uno por la nube abren y cierran la salida en el tiempo pedido (±1 s); cortar funciona; reiniciar en medio deja la salida apagada y el resultado `restart`.
3. El guardián cierra la salida con el programa principal trabado.
4. En el portal, con el C3 de pruebas: regar por cantidad y por tiempo, ver la cuenta regresiva, cortar, cambiar caudal y goteros.
5. Las demás placas compilan y no cambian de comportamiento.
