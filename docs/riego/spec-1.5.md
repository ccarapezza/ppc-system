# Registro de riegos, historial y sesión — especificación (firmware 1.5.0)

Segunda versión del sistema de riego. Alcance acordado el 6/12/2026:

- La placa **anota cada riego** (cuándo, cuánto, quién lo pidió y cómo terminó) y lo manda a la nube.
- El portal muestra el **historial**: sensores y riegos sobre una línea de tiempo.
- El portal **confirma antes de regar** a mano, con el resumen de lo que se va a regar.
- La **sesión** del portal dura 30 días y se recupera sola cuando vuelve la red.
- «Programado» registra lo que existe hoy: un horario de la placa que enciende la salida del canal. Los pulsos programados por cantidad quedan para la versión siguiente.

Lo que no cambia está en [spec-1.4.md](spec-1.4.md).

## 1. Qué es un riego

Un riego es **cada vez que se abre la válvula del canal 1**, sea como sea:

| Cómo se abrió | `mode` | `source` |
|---|---|---|
| Botón «Regar» (portal o página de la placa) | `pulse` | `manual` |
| Salida 1 encendida a mano en «Salidas» | `direct` | `manual` |
| Un horario de la placa que enciende la salida 1 | `direct` | `schedule` |
| Pulso programado (versión siguiente) | `pulse` | `schedule` |

Un pedido rechazado (pulso con la válvula ya abierta, tiempo fuera de rango) no es un riego: no se anota.

### El evento

```json
{"seq": 12, "at": 1796565731, "mode": "pulse", "source": "manual",
 "planned": 225, "elapsed": 225, "ml": 250, "lph": 4, "drippers": 6, "result": "ok"}
```

| Campo | Qué es |
|---|---|
| `seq` | Número del riego en esa placa: 1, 2, 3… No vuelve atrás ni se repite |
| `at` | Inicio, hora universal (época Unix). Falta si la placa no tenía la hora |
| `mode`, `source` | Ver la tabla de arriba |
| `planned` | Segundos pedidos. 0 si la salida se encendió sin tiempo de corte |
| `elapsed` | Segundos que estuvo abierta la válvula |
| `ml` | mL estimados **por gotero** (por planta), con un decimal |
| `lph`, `drippers` | Ajustes del canal en ese momento. El total es `ml × drippers` |
| `result` | Cómo terminó |

| `result` | Qué pasó |
|---|---|
| `ok` | Terminó el tiempo pedido, o apagaron la salida que estaba encendida sin tiempo de corte |
| `stopped` | Lo cortaron con «Cortar riego» |
| `interrupted` | Apagaron la salida por otro lado en medio de un pulso |
| `guard` | Lo cerró el guardián (el programa principal no llegó a tiempo) |
| `restart` | La placa se reinició o se quedó sin luz con la válvula abierta |

## 2. El registro en la placa

- Vive en `/irrigation-log.json`. Guarda los **últimos 12 riegos**; el más viejo se pierde.
- El riego se anota **al abrir** la válvula y se completa **al cerrarla**. Mientras está abierta se guarda cuánto lleva una vez por minuto.
- Si la placa se reinicia o se corta la luz con la válvula abierta, al arrancar el riego queda cerrado como `restart`, con lo que llevaba (en un corte de luz, hasta el último minuto guardado).
- «Último riego» sale del registro: ya no se pierde al reiniciar.
- Un archivo roto o de otra versión se ignora: el registro arranca vacío y la numeración empieza de nuevo. Por eso quien lee el historial distingue los riegos por número **y** hora de inicio.

### Envío a la nube

Cada riego sale por `devices/<MAC>/info` como `{"irrigationEvent": {…}}`:

- al cerrarse la válvula, y **una segunda vez 5 minutos después** (los mensajes salen sin acuse: así uno perdido no deja un riego sin anotar);
- lo que no pudo salir (sin Wi-Fi, o con la página de la placa abierta) sale al reconectar;
- un evento por segundo como mucho.

Quien lee el historial descarta los repetidos por `seq` + `at`.

## 3. La válvula arranca siempre cerrada

Hasta la 1.4.0 había un caso en que la placa guardaba la válvula como «encendida» (un pulso en curso y otra salida que cambiaba en ese momento) y, después del siguiente reinicio, **arrancaba abierta**. En la 1.5.0:

- la salida del canal de riego **nunca se guarda como encendida**;
- al arrancar, esa salida **empieza siempre apagada**, y si el archivo de estados la tenía encendida se corrige;
- las otras salidas se siguen restaurando como antes;
- un horario que debía tener la válvula abierta en el momento del reinicio no la vuelve a abrir: riega de nuevo en su próximo encendido.

Además, la actualización por Wi-Fi espera también si la válvula está abierta sin tiempo de corte (antes sólo esperaba a los pulsos).

## 4. Página de la placa

- `GET /irrigation/log` devuelve el registro: el riego abierto (si lo hay) y los cerrados, con cuántas veces salió cada uno hacia la nube.
- `GET /irrigation` suma al último riego `seq`, `mode` y `source`.
- «Regar» pide siempre confirmación, con el mismo resumen que el portal.

## 5. Nube (OpenRemote)

| Atributo | Tipo | Historial |
|---|---|---|
| `irrigation0Event` | objeto JSON (el evento) | Sí: un punto por cada aviso de la placa |
| `irrigation0LastSource`, `irrigation0LastMode` | texto | No |
| `irrigation0Last*` (los de la 1.4) | — | No (antes guardaban un punto repetido por minuto) |
| Sensores (`temperature`, `humidity`, `vpd`, `probeTemperature`) | número | Sí, como antes |

El historial se guarda **60 semanas** (unos 14 meses) para todos los atributos.

Desde la 1.5.1, mientras un sensor falla la placa no manda sus lecturas (sólo `sensorOk` o `probeOk` en falso): el historial queda con un hueco. Hasta la 1.5.0 mandaba un 0, que quedaba guardado como medición.

El valor actual de `irrigation0Event` no es necesariamente el último riego (por los reenvíos): para eso están `irrigation0Last*`.

## 6. Portal

### Confirmación antes de regar

«Regar» abre siempre una confirmación con: placa y canal, cantidad por planta, goteros y su caudal, **total estimado**, duración y hora en que termina. El botón dice cuánto se va a regar («Regar 1,5 L»). Lleva un aviso si el riego pasa de 10 minutos y otro si el canal tiene cargado un solo gotero. Encender a mano la salida del canal también pide confirmación, porque abre la válvula sin tiempo de corte. Las demás salidas no.

### Historial

Pestaña **Historial** en el detalle de la placa (`?placa=<MAC>&vista=historial&rango=7d`).

| Período | Cada punto resume |
|---|---|
| 24 horas | 5 minutos |
| 7 días | 1 hora |
| 30 días | 6 horas |

- Una tira por cosa medida, todas sobre el mismo eje del tiempo: **Riego**, **Temperatura** (ambiente y sonda), **Humedad**, **VPD**.
- Sensores: línea con el promedio de cada tramo y franja de la mínima a la máxima. Donde la placa no reportó, la línea se corta.
- Riego: una barra por riego (una por día en 30 días). El alto es lo que recibió cada planta; el color, si fue a mano o programado. Un riego cortado muestra en contorno lo que se había pedido. Debajo, la lista de riegos.
- Un solo cursor cruza todas las tiras: señalar una hora en una muestra el valor de esa hora en las demás.
- Sin cursor, cada tira muestra lo último que llegó.
- Los riegos anteriores a la 1.5.0 no figuran: la placa no los anotaba.

### Sesión

- La sesión dura **30 días**; el token de acceso, 5 minutos, y el portal lo renueva solo.
- Sin red, el portal avisa «Sin conexión. Reintentando…» y sigue probando; cuando vuelve, sigue donde estaba.
- Si la sesión venció de verdad, lleva al ingreso y vuelve a la misma placa y vista. Con dos intentos fallidos en 5 minutos deja de redirigir y muestra un botón.
- Un riego nunca se reenvía después de volver a ingresar.

## 7. Límites conocidos

- Los riegos de una apertura a mano o por horario no tienen tope de tiempo (el tope de 60 minutos es de los pulsos).
- La hora de los riegos depende del reloj de la placa. Sin hora, el portal los ubica por la hora en que llegó el aviso y los marca como «hora aproximada».
- El registro de la placa guarda 12 riegos: si pasa más que eso sin conexión, los más viejos no llegan a la nube.
- La cantidad sigue siendo estimada por el caudal nominal del gotero.
