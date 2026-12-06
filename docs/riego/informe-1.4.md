# Riego por pulsos — informe de la versión 1.4.0

Trabajo hecho el 6/12/2026 según [spec-1.4.md](spec-1.4.md) y [plan-1.4.md](plan-1.4.md). Todo lo del plan quedó hecho y desplegado, incluida la placa instalada.

## Estado al terminar

| Qué | Estado |
|---|---|
| Código | Commiteado y pusheado en `feat/base-platform` (8 commits, de `3efad42` a `cc29b61`, más este informe) |
| Portal (`app.cc-lab.space`) | Desplegado con el panel de riego |
| Firmware `ppc-riego-c3` 1.4.0 | Publicado en el servidor de actualizaciones |
| **Riego C3** (la instalada) | 1.4.0 instalada por Wi-Fi y confirmada a las 04:51; en línea, riego en reposo, las cuatro salidas apagadas. **No se disparó ningún pulso en ella.** |
| **C3 de pruebas** | 1.4.0 instalada por Wi-Fi; página local nueva; vinculada a tu cuenta |

## Cómo se usa

En el portal, abrí la placa: arriba de "Salidas" está **Riego · canal 1**.

1. Elegí **Por cantidad** (mL por planta) o **Por tiempo**. Abajo aparece la conversión y el total del canal.
2. **Regar**. Aparece la cuenta regresiva, la barra de avance y lo regado hasta el momento. **Cortar riego** lo corta.
3. "Goteros de 4 L/h" → **Cambiar** para cargar el caudal del gotero y cuántos goteros tiene el canal. Hoy "Riego C3" tiene **1 gotero cargado**: poné el número real para que el total dé bien.

![Panel de riego del portal durante un pulso](img/portal-regando.png)

La pantalla de la placa muestra el riego mientras dura (tiempo que falta y mL regados sobre los pedidos) y después vuelve al carrusel.

## Decisiones que tomé sin consultarte

| Decisión | Por qué |
|---|---|
| Tope de 60 minutos por pulso | Un error de tipeo no puede dejar la válvula abierta horas |
| Pulsos de más de 10 minutos piden confirmación | Idem |
| Si la salida 1 está encendida a mano, no arranca un pulso | El "encendida a mano" queda guardado en la placa; mezclarlo con un pulso podía dejar la válvula abierta después de un reinicio |
| El pulso nunca se guarda como "encendida" | Si la placa se reinicia regando, arranca con la válvula cerrada |
| Guardián: cierra la válvula 2 s después del fin si el programa principal no lo hizo | El programa principal puede quedar trabado varios segundos en la red |
| Con un riego en curso la placa no busca ni instala actualizaciones | Instalar reinicia la placa y cortaría el riego |
| La cantidad por planta se manda a la placa en mL y la convierte ella | Una sola cuenta, con el caudal que tiene guardado la placa |
| Goteros por defecto: 1 | No me dijiste cuántos tiene el canal |
| Cantidades de menos de 100 mL se muestran con un decimal | Sin él, "13 mL por planta · 80 mL en total" parece una cuenta mal hecha |

## Qué se probó

| Prueba | Resultado |
|---|---|
| Pruebas en PC del núcleo (conversión, arranque, corte, fin, tope, rechazos, interrupción, guardián, reinicio, vuelta del contador de tiempo) | 14 nuevas, 41 en total: todas bien |
| Banco por HTTP en el C3 de pruebas | 32 de 32: pulso por tiempo (10 s medidos: 10,1 s) y por cantidad, corte, ajustes, límites, rechazos |
| Reinicio en medio de un pulso | La salida arranca apagada; queda anotado "llevaba 10 de 60 s" |
| Guardián, con el programa principal congelado a propósito | La válvula se cerró sola a los 10 s de un pulso de 8 s |
| Por la nube (atributos de OpenRemote → placa → de vuelta) | 12 de 12 |
| Portal con nube simulada (sesión y placa simuladas) | 22 de 22, incluidos los casos de placa que no responde y placa sin conexión |
| **Portal real desplegado**, con tu usuario y el C3 de pruebas | 10 de 10: ajustes, riego por cantidad (confirmado en 1,9 s), cuenta regresiva, fin, riego por tiempo y corte |
| Página local, con navegador automático | 15 de 15 |
| La actualización espera al riego | Con un pulso de 100 s en curso no consultó ni se reinició; consultó 3 s después de terminar, instaló la 1.4.0 y la confirmó |
| Las demás placas (5 variantes ESP8266) | Compilan; el módulo de riego no está en ellas |

![Página local de la placa durante un pulso](img/pagina-local-regando.png)

## Qué no se probó

- **Un pulso real en "Riego C3".** Maneja la válvula de verdad y no había nadie mirando. La primera vez conviene un pulso corto estando al lado.
- **La pantalla OLED del riego.** El C3 de pruebas no tiene pantalla: la pantalla está programada, pero no la vi funcionando. Es lo primero que conviene mirar en "Riego C3".
- **Un pulso largo completo** (se probó que acepta 60 minutos y se cortó enseguida).
- **Un horario programado que actúe sobre el canal 1 durante un pulso** en la placa real; está cubierto por la prueba de "apagaron la salida por otro lado".
- Una **caída de tensión** real, que sigue sin poder provocarse en banco.

## Para que sepas

- **La página local de "Riego C3" no tiene la tarjeta de riego.** Esa página vive en la memoria de la placa y no se actualiza por Wi-Fi. Hay que grabarla por USB, y eso borra el Wi-Fi y el alta, que hay que rehacer.
- **Mientras la página de la placa está abierta, la placa pausa la nube** (es así desde siempre): el portal la ve sin conexión, aunque el riego siga. En el C3 esa pausa no hace falta (le sobra memoria); se puede quitar si querés.
- **El despliegue reinició el broker de las placas.** Las dos se reconectaron solas en segundos.
- **El C3 de pruebas quedó en el Wi-Fi de tu celular ("POCO F5 Pro")**, porque la PC se había pasado a esa red y necesitaba verlo. Aparece en tu portal como "C3 de pruebas"; lo podés desvincular desde ahí.
- **Las dependencias del portal en esta PC se reinstalaron.** `pnpm` las removió al correr el lint (estaban instaladas con npm) y las volví a instalar con el archivo de versiones del proyecto. El portal compila y pasa el lint; no cambió ningún archivo del repo.
- **El firmware del C3 ocupa el 95,6 % de su lugar** (1,25 de 1,31 MB). La próxima función grande no va a entrar sin cambiar el reparto de la memoria, y eso se hace por USB.
- En una pantalla de 128×64 el renglón "N de M mL por planta" se corta con cantidades de cuatro cifras. La tuya es de 128×32 y no le pasa.

## Lo que sigue

1. Pulsos programados (hora, días, duración o cantidad) y series de pulsos.
2. Canal 2 y manejo de la bomba.
3. Caudalímetro, para medir en vez de estimar.
4. Acumulado del día en el portal (OpenRemote ya guarda el historial).
5. Más lugar para el firmware en el C3.
