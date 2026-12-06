# Registro de riegos, historial y sesión — informe de la versión 1.5.0

Trabajo hecho el 6/12/2026 según [spec-1.5.md](spec-1.5.md) y [plan-1.5.md](plan-1.5.md). Todo lo del plan quedó hecho y desplegado, incluida la placa instalada.

## Estado al terminar

| Qué | Estado |
|---|---|
| Código | Commiteado y pusheado en `feat/base-platform` (de `ef9a0d3` en adelante) |
| Portal (`app.cc-lab.space`) | Desplegado: sesión nueva, confirmación antes de regar y pestaña **Historial** |
| Keycloak y OpenRemote | Sesión de 30 días, historial de 60 semanas, atributo de riegos en las tres placas |
| Firmware `ppc-riego-c3` 1.5.0 | Publicado en el servidor de actualizaciones |
| **Riego C3** (la instalada) | 1.5.0 instalada por Wi-Fi y confirmada a las 12:34; en línea, riego en reposo, las cuatro salidas apagadas. **No se disparó ningún riego en ella**, y la válvula no se abrió durante la actualización |
| **C3 de pruebas** | 1.5.0 instalada por Wi-Fi desde la 1.4.0; registro de riegos del banco a la vista en el portal |
| Página local de la placa | Código listo y probado con una placa simulada; **no está grabada en ninguna placa** |

## Lo que pediste y cómo quedó

### 1. La sesión que «vencía» en el celular

Lo que pasaba: al volver al portal después de un rato, el celular todavía no tenía red. El portal intentaba renovar la sesión **una sola vez**, fallaba y no volvía a probar: quedaba el cartel pegado, sin botón. Además el token duraba 60 segundos y se renovaba cada segundo y medio, y la sesión entera no pasaba de un día.

Ahora:

- La sesión dura **30 días**. La primera vez te va a pedir ingresar de nuevo.
- Sin red avisa «Sin conexión. Reintentando…» y sigue probando; cuando vuelve la red sigue donde estaba, sin recargar.
- Si la sesión venció de verdad, te lleva solo al ingreso y **vuelve a la misma placa y a la misma vista**.
- Nunca reenvía un riego después de volver a ingresar.

### 2. Confirmación antes de regar

«Regar» abre siempre una confirmación con lo que se va a regar: cantidad por planta, goteros, **total estimado**, duración y a qué hora termina. El botón dice la cantidad («Regar 1,5 L»). Avisa si el riego pasa de 10 minutos y si el canal tiene cargado un solo gotero.

![Confirmación antes de regar](img/portal-confirmar-riego.png)

Encender a mano la salida 1 en «Salidas» también pide confirmación, porque abre la válvula sin tiempo de corte. Las otras salidas no.

### 3. Historial de sensores y de riego

En el detalle de la placa hay una pestaña nueva, **Historial**, con 24 horas, 7 días o 30 días.

- **Riego**: una barra por cada riego. El alto es lo que recibió cada planta; el color dice si fue **a mano** o **programado**. Arriba, el total del período; abajo, la lista: cuándo, cuánto por planta y en total, cuánto duró y cómo terminó. Un riego cortado muestra en contorno lo que se había pedido.
- **Temperatura** (ambiente y sonda), **Humedad** y **VPD**: la línea es el promedio y la franja clara va de la mínima a la máxima. Donde la placa no reportó, la línea se corta.
- Tocar (o pasar el mouse por) cualquier gráfico pone un cursor en todos: se ve qué pasaba con cada cosa a esa hora.

![Historial: riego](img/portal-historial-riego.png) ![Historial: cursor en los sensores](img/portal-historial-cursor.png)

Qué cuenta como riego: **cada vez que se abre la válvula del canal 1**.

| Cómo se abrió | Figura como |
|---|---|
| Botón «Regar» | A mano |
| Salida 1 encendida en «Salidas» | A mano, «con la salida encendida» |
| Un horario de la placa que enciende la salida 1 | Programado |

Los sensores ya tienen historia (la nube los venía guardando). **Los riegos empiezan a anotarse con la 1.5.0**: los anteriores no existen en ningún lado.

## Un problema que encontré y arreglé

En la 1.4.0, si durante un pulso se encendía o apagaba **otra** salida, la placa guardaba la válvula como «encendida» y, después del próximo reinicio, **arrancaba con la válvula abierta**. Lo reproduje en el C3 de pruebas con la 1.4.0 real.

En la 1.5.0 la válvula **arranca siempre cerrada**: nunca se guarda como encendida, y si el archivo de la placa la tenía encendida, se corrige al arrancar. Lo comprobé actualizando el C3 de pruebas por Wi-Fi justo en ese estado: arrancó con la válvula cerrada y la otra salida como estaba.

«Riego C3» no estaba en ese estado: en su historial no hay ningún pulso desde que tiene la 1.4.0.

## Decisiones que tomé sin consultarte

| Decisión | Por qué |
|---|---|
| El token dura 5 minutos y la sesión queda guardada en el navegador | Así los 30 días valen aunque el celular cierre la pestaña. «Salir» la borra |
| Cada riego sale dos veces hacia la nube (al cerrar y 5 minutos después) | Los mensajes de la placa salen sin acuse; el portal descarta el repetido |
| La placa guarda los últimos 12 riegos | Alcanza para mandar lo pendiente cuando vuelve la conexión, y ocupa poco |
| Con la válvula abierta, la placa anota cuánto lleva una vez por minuto | Si se corta la luz, el riego queda anotado con lo que llevaba |
| Tras un reinicio, un horario que tenía la válvula abierta no la vuelve a abrir | Es el precio de que nunca arranque abierta; riega en su próximo encendido |
| La actualización por Wi-Fi espera también si la válvula está abierta a mano | Antes sólo esperaba a los pulsos |
| El historial se lee directo de OpenRemote, con tu sesión | Sin servidor nuevo que mantener |
| Gráficos hechos a mano, sin librería | Lo que hacía falta es poco, y el portal no carga nada de más |
| «Último riego» y compañía ya no guardan historia en la nube | Guardaban un punto repetido por minuto; el historial sale del atributo nuevo |
| El historial se guarda 60 semanas | Para comparar con el año anterior. Hoy la base pesa 50 MB y hay 61 GB libres |

## Qué se probó

| Prueba | Resultado |
|---|---|
| Pruebas en PC del firmware | 55, todas bien (28 del riego: registro, origen, apertura directa, reinicio, reenvíos, archivo roto, salidas que no se guardan) |
| Banco en el C3 de pruebas por USB | 34 de 34: pulsos, cortes y rechazos; salida encendida a mano y por horario; reinicio en medio de un riego; otra salida conmutada durante un pulso y reinicio; órdenes por la nube; cada evento llega dos veces |
| Actualización del C3 de pruebas por Wi-Fi, desde la 1.4.0 con la válvula guardada como encendida | Arrancó con la válvula cerrada, corrigió el archivo, conservó el registro y confirmó la 1.5.0 |
| Reiniciar OpenRemote no reenvía órdenes a las placas | Comprobado en el stack local y en producción, mirando el broker |
| Pruebas unitarias del portal | 36 de 36 |
| Portal con Keycloak y nube simulados, en navegador | Sesión 62 de 62, confirmación 30 de 30, historial 60 de 60 (también contra la compilación de producción) |
| **Sesión en producción**, con tu usuario | 16 de 16: 100 segundos sin red con el token vencido y se recupera sola; sesión anulada → ingreso → misma placa |
| **Historial en producción**, con tu usuario | 20 de 20: gráficos de «Riego C3» con datos reales, riegos del banco en «C3 de pruebas», sin ninguna orden hacia las placas |
| Página local con una placa simulada | 12 de 12 |
| Las demás placas (ESP8266) | Compilan; su comportamiento no cambia |

## Qué no se probó

- **Un riego real en «Riego C3».** Sigue sin dispararse ninguno. El primero conviene hacerlo corto y estando al lado; después tiene que aparecer en Historial.
- **30 días de datos reales.** «Riego C3» tiene historia desde el 4/12; los períodos largos se probaron con datos simulados.
- **Más de 12 riegos sin conexión**, y un **corte de luz** real en medio de un riego (se probó con reinicios).
- **La página local nueva en una placa.** Se probó en la PC contra una placa simulada.

## Para que sepas

- **Cuando un sensor fallaba, la placa mandaba 0 y eso quedaba en el historial.** Corregido el mismo día con la 1.5.1: ver [más abajo](#después-la-151-y-el-sensor-que-mandaba-0).
- **La válvula de «Riego C3» estuvo abierta el 5/12 de 17:26 a 18:17** (51 minutos, con la salida encendida sin tiempo de corte). No figura como riego porque fue con la 1.4.0.
- **La página local de las placas sigue siendo la anterior.** Para tener ahí la confirmación hay que grabarla por USB, y eso borra el Wi-Fi, el alta y el registro de riegos.
- **Mientras la página de la placa está abierta, la placa pausa la nube.** Los riegos de ese rato llegan al historial cuando la cierran.
- **El firmware ocupa el 96,4 % de su lugar** en el C3 (quedan 46 KB). La 1.5.0 sumó 10 KB.
- **El C3 de pruebas** quedó en el Wi-Fi al que está conectada esta PC, con dos horarios de prueba desactivados (PRUEBA1 y PRUEBA2) y los riegos del banco en su historial.
- En el OpenRemote **local** de esta PC quedó una placa de prueba («Prueba reinicio»). No está en producción.
- Conviene **medir la base de datos en una semana** para ver cuánto crece con el historial de 60 semanas.

## Lo que sigue

1. Pulsos programados por cantidad (hora, días, mL) y edición de horarios desde el portal.
2. Tope de tiempo para la válvula abierta a mano.
3. Canal 2 y manejo de la bomba.
4. Caudalímetro, para medir en vez de estimar.
5. Más lugar para el firmware en el C3.

## Después: la 1.5.1 y el sensor que mandaba 0

Hecho el mismo 6/12, a pedido.

**Qué pasaba.** La placa publicaba el valor con que arranca (0) cuando un sensor todavía no había leído o no estaba conectado, junto con el aviso de «sensor en falla». La nube guarda como medición todo valor que recibe, así que el 0 quedaba en el historial:

- en «Riego C3», tres ceros de la sonda el 5/12, cada uno en el primer mensaje después de un reinicio (la sonda recién leía a los 5 segundos de arrancar);
- en el C3 de pruebas, que no tiene sensores conectados, una línea en 0 desde que se registró.

**Qué cambió (firmware 1.5.1).**

- Con un sensor en falla la placa informa sólo que falla, sin lecturas. El historial queda con un hueco en vez de un 0; el portal ya mostraba el aviso de sensor en la vista Estado.
- Tampoco repite la última lectura buena mientras el sensor falla.
- La sonda lee una vez al arrancar, antes del primer mensaje (el sensor de ambiente ya lo hacía).
- La página de la placa no cambia: ya mostraba «sin lectura» en ese caso.

**Los ceros que ya estaban guardados** se borraron de la base de producción: sólo las lecturas en 0 guardadas mientras la propia placa informaba el sensor en falla (3 de la sonda de «Riego C3» y 1078 por sensor del C3 de pruebas). Antes se exportaron a `~/ppc-ws/backups/historial-ceros-borrados-2026-12-06.csv`.

**Estado.** La 1.5.1 quedó instalada por Wi-Fi en las dos C3 (C3 de pruebas 20:20, «Riego C3» 20:48), sin mandarles ninguna orden. «Riego C3» siguió en reposo y con las cuatro salidas apagadas.

| Prueba | Resultado |
|---|---|
| Pruebas en PC del firmware | 64 de 64 (9 nuevas: qué informa la placa con el sensor bien y en falla) |
| Las demás placas | Compilan las diez; la 1.5.1 pesa 448 bytes más que la 1.5.0 |
| C3 de pruebas (sin sensores), escuchando el broker | Con la 1.5.0 mandaba `"temperature":0 … "sensorOk":false`; con la 1.5.1, sólo `"sensorOk":false`. La nube dejó de guardar lecturas suyas |
| «Riego C3» (con sensores), escuchando el broker | El primer mensaje después del reinicio ya trae ambiente y sonda con lecturas reales |
| Portal en producción | 19 de 19: la mínima de la sonda de «Riego C3» pasó de 0 a 20,7 °C en 7 y 30 días; el C3 de pruebas figura «sin lecturas» en vez de una línea en 0 |

No se probó desconectar un sensor de «Riego C3» con la placa andando: ese caso está cubierto por las pruebas en PC y por el C3 de pruebas, que nunca tuvo sensores.

**Para tener en cuenta.** La señal Wi-Fi de «Riego C3» es muy débil: −91 dBm de promedio desde que se instaló. La primera descarga de la 1.5.1 falló y la placa la reintentó sola 15 minutos después.
