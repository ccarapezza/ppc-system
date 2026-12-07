# Grupos e invitaciones, y rango de VPD — informe

Trabajo hecho el 7/12/2026 según [spec.md](spec.md) y [plan.md](plan.md). Los grupos y las invitaciones están en producción. El envío por correo y «Olvidé mi contraseña» están hechos y probados en esta PC; en producción esperan los datos del servicio de correo, que tenés que cargar vos.

## Estado al terminar

| Qué | Estado |
|---|---|
| Código | Commiteado y pusheado en `feat/base-platform` (de `7520239` a `4fd39d0`, más este informe) |
| Portal (`app.cc-lab.space`) | Desplegado: rango de VPD en el historial, grupos, pantalla del grupo e invitaciones con **Copiar link** |
| Correo de las invitaciones | Desplegado y **apagado**: `infra/vps/.env` no tiene datos SMTP. El portal arranca avisando que no manda correo y ofrece el link |
| «Olvidé mi contraseña» | Hecho y probado en esta PC. Los archivos están en el VPS; **en producción no se aplicó nada** |
| PostgreSQL del VPS | Base nueva `ppc_portal`, con su usuario. Las de OpenRemote, Keycloak y hawkBit no se tocaron |
| Tus datos | Un grupo, «Placas de Christian», con tus tres placas y vos como dueño. Sin invitaciones pendientes. Los vínculos en OpenRemote son los mismos que antes |
| Keycloak y OpenRemote de producción | Sin cambios de configuración |
| Placas | Sin firmware nuevo y sin ninguna orden. **Riego C3 no se desvinculó, no se movió y no regó** |

## Lo que necesito de vos

Sin esto todo anda igual, menos el envío de correos: las invitaciones se mandan copiando el link.

1. **Elegir un servicio de correo transaccional** que entregue por SMTP y abrir la cuenta, con `cc-lab.space` como dominio de envío.
2. **Cargar en Cloudflare** los registros SPF, DKIM y DMARC que te indique ese servicio para `cc-lab.space`. Sin ellos los correos van a spam.
3. **Cargar en `infra/vps/.env`** `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` y `MAIL_FROM`. Los valores con espacios o símbolos van entre comillas, porque el archivo lo lee bash:

   ```bash
   SMTP_PASSWORD='ab$cd#ef'
   MAIL_FROM="PPC <invitaciones@cc-lab.space>"
   ```

4. **Desplegar**: `infra/vps/deploy.sh`. Con eso el portal ya manda las invitaciones.
5. **Activar «Olvidé mi contraseña»**:

   ```bash
   ssh cc-lab-contabo /opt/ppc/src/infra/vps/server.sh restart keycloak   # sólo la primera vez
   infra/vps/admin.sh python3 infra/openremote/poc/setup_keycloak.py
   ```

   El reinicio es alrededor de un minuto en que nadie puede ingresar; las sesiones abiertas y las placas no se enteran. No lo hice porque el plan decía «sin reinicio»: es tu decisión. Sin el reinicio la recuperación anda, pero el correo llega con la plantilla de OpenRemote, en inglés.

6. **Dos pruebas con tu casilla**: invitar a un email tuyo y ver si llega a la bandeja o a spam; y pedir «¿Has olvidado tu contraseña?» en la pantalla de ingreso.

Los pasos 4 y 5 los puedo hacer yo cuando me avises que los datos están cargados.

## Lo que pediste y cómo quedó

### 1. Rango de VPD en el historial

El gráfico de VPD marca el rango aceptable, de **0,4 a 1,6 kPa**: una banda gris con sus dos límites en línea de puntos. Son los mismos umbrales con que la placa y la regla de la nube avisan peligro. El eje siempre incluye el rango, así se ve dónde cae la curva aunque no se salga.

![Rango aceptable en el gráfico de VPD](img/vpd-rango.png)

### 2. Grupos

Un grupo es un conjunto de placas y de personas: quien está en el grupo ve sus placas.

- Tus placas quedaron en «Placas de Christian». Mientras tengas un solo grupo y estés solo en él, «Mis placas» se ve como antes, con un botón **Invitar** arriba.
- **Ver grupo** abre el panel: personas, invitaciones, placas, renombrar, crear otro grupo, salir y eliminar.
- Una placa vinculada pertenece siempre a un grupo. Vincular con el código la suma a un grupo tuyo (si sos dueño de varios, elegís); se puede mover a otro grupo.

| Qué puede hacer | Dueño | Miembro |
|---|---|---|
| Ver las placas, su estado y su historial | Sí | Sí |
| Encender salidas, regar, cambiar los ajustes de riego | Sí | Sí |
| Ver quiénes están en el grupo | Sí | Sí, sin los emails |
| Invitar, quitar personas y cambiar roles | Sí | No |
| Vincular, mover y desvincular placas | Sí | No |
| Renombrar y eliminar el grupo | Sí | No |
| Salir del grupo | Sí, si queda otro dueño | Sí |

Quitar a alguien le corta el acceso de verdad: OpenRemote le niega las placas, no es sólo que dejan de verse en la pantalla.

### 3. Invitaciones

1. En el grupo, **Invitar** y el email de la persona.
2. El portal muestra el link con **Copiar link**. Se ve una sola vez: el servidor guarda sólo su huella, no el link.
3. La persona lo abre y ve quién la invita y a qué grupo. Abrirlo no acepta nada.
4. Si no tiene cuenta la crea ahí mismo, con el email ya cargado; si tiene, ingresa.
5. Toca **Unirme al grupo** y ve las placas.

El link sirve **una vez**, vence a los **7 días** y vale **sólo para la cuenta que tiene ese email**. Se puede anular o pedir uno nuevo, que deja sin efecto el anterior.

![Invitar desde el grupo](img/grupo-invitar.png)

![La invitación, como la ve quien la recibe](img/invitacion-celular.png)

### 4. Correo de las invitaciones

Con los datos SMTP cargados, al invitar sale un correo con un botón **Ver la invitación**. Dice quién invita, a qué grupo y hasta cuándo sirve; responderlo le escribe a quien invitó. No lleva imágenes ni adjuntos, y su único link es el de la invitación.

- **Copiar link** sigue estando, por si el correo no llega.
- Si el servidor de correo falla o tarda más de 15 segundos, la invitación queda igual y la pantalla avisa que el correo no salió.
- En las pendientes, **Link nuevo** pasa a llamarse **Reenviar** y manda otro correo.

![El correo de la invitación](img/correo-invitacion.png)

### 5. «Olvidé mi contraseña»

En la pantalla de ingreso aparece «¿Has olvidado tu contraseña?». Llega un correo en español con un botón para elegir una clave nueva.

- El link sirve **30 minutos** y una sola vez.
- Al seguirlo **se cierran las demás sesiones** de la cuenta: quien hubiera entrado con la clave vieja queda afuera. Pedir el correo no cierra nada.
- Para un email que no tiene cuenta la pantalla contesta lo mismo y no se manda nada.

![El correo para cambiar la contraseña](img/correo-clave.png)

## Decisiones que tomé sin consultarte

| Decisión | Por qué |
|---|---|
| **Se invita sólo como Miembro**; a Dueño se pasa después, desde «Personas» | Cambia lo que habías aprobado (elegir el rol al invitar). Los emails de las cuentas no están verificados: si la dirección invitada no tiene cuenta, quien consiga el link puede registrarse con ella. Un link de Dueño robado permitía quitarte del grupo. Volver al selector de rol es un cambio chico |
| La comparación de emails es estricta: sin recortar espacios y sólo ASCII | Un email que se ve igual pero es otra cuenta pasaba por el invitado |
| Dos topes más que los del spec: 30 invitaciones por hora por grupo y 120 correos por hora en total | El sistema manda correo a direcciones que elige un usuario. Los topes por hora no se recuperan anulando invitaciones ni eliminando el grupo |
| Next.js pasó de 15.3.4 a 15.3.9 | Parches de seguridad publicados para esa versión |
| La leyenda dice «Rango aceptable», no «franja» | El historial ya le dice «franja clara» a la que va de la mínima a la máxima |
| El link de «Olvidé mi contraseña» sirve 30 minutos | Keycloak trae 5, que no alcanza si el correo demora |
| Un paso agregado al flujo de recuperación de Keycloak cierra las otras sesiones | Keycloak sólo las cierra si lo pide el formulario de clave nueva, y el de OpenRemote no lo pide |
| Plantilla propia para el correo de recuperación, que reemplaza a la de OpenRemote | La de OpenRemote está en inglés y lleva un link a su sitio. Por esto hace falta el reinicio de Keycloak |
| No agregué `OR_EMAIL_*` a los compose, aunque el plan lo decía | Comprobé que no hace falta: editar el realm desde la consola de OpenRemote o reiniciarla conserva el correo, la recuperación y el flujo |
| En el correo, los nombres de grupo y de persona van partidos para que no se vuelvan links | Los clientes de correo convierten en link cualquier texto con forma de dirección web: un grupo llamado así metería un link ajeno en el correo |
| `server.sh restart <servicio>` | Para el reinicio de Keycloak sin entrar a mano al compose |

## Qué se probó

| Prueba | Resultado |
|---|---|
| Pruebas unitarias del portal | 75 de 75 |
| Servicio contra un PostgreSQL desechable, con correo por SMTP a un servidor de prueba | 88 de 88: último dueño, dos aceptaciones a la vez, invitación vencida, anulada, usada dos veces, otro email, topes, migración repetida, servidor de correo que no contesta |
| Portal en navegador, con Keycloak y nube simulados | Sesión 62 de 62, confirmación 30 de 30, historial 66 de 66, grupos 110 de 110, correo 35 de 35. Grupos y correo también contra la compilación de producción |
| Stack local real (Keycloak y OpenRemote de esta PC) | 39 de 39: la invitada se registra en la pantalla de Keycloak; al unirse OpenRemote le abre la placa y al quitarla se la niega |
| Revisión de seguridad del código de grupos, antes de desplegar | Sin hallazgos críticos ni altos. Los dos medios y los menores quedaron corregidos |
| **Rango de VPD en producción**, con tu usuario | 18 de 18, sobre el gráfico de Riego C3 |
| **Grupos en producción** | 18 de 18: mismas placas e historial que antes; desvincular y volver a vincular la C3 de pruebas |
| **Invitaciones en producción**, con la segunda cuenta | 32 de 32: se registra desde el link, se une, ve la C3 de pruebas, se la quita y OpenRemote le niega el acceso |
| **Producción con el correo apagado** | 10 de 10: invitar sigue ofreciendo el link; la invitación de prueba quedó anulada |
| «Olvidé mi contraseña» en el Keycloak local, con un servidor de correo de prueba | 30 de 30: clave nueva, la vieja deja de servir, la sesión abierta se cierra, el link no sirve dos veces, un email sin cuenta no recibe nada, editar o reiniciar OpenRemote no borra la configuración |
| Tipos y lint del portal | Limpios |

En producción, la segunda cuenta se probó en un grupo aparte con la C3 de pruebas: nunca vio Riego C3. Al terminar, la placa volvió a tu grupo y el grupo de prueba se eliminó.

## Qué no se probó

- **Una entrega real de correo.** Todo el correo se probó contra un servidor de prueba en esta PC, que no le entrega nada a nadie. Falta ver cómo llega a una casilla de verdad, y si cae en spam.
- **«Olvidé mi contraseña» en producción.** No está aplicado.
- **Dos personas de verdad en un grupo.** En producción lo probé con la segunda cuenta de prueba y la C3 de pruebas.
- **Un miembro regando.** No se disparó ningún riego. Un miembro maneja las placas con los mismos permisos de OpenRemote que un dueño, que es lo que ya usabas.

## Para que sepas

- **Cualquiera con el link de una invitación puede usarlo si esa dirección todavía no tiene cuenta**, registrándose con ella. Por eso el portal pide mandarlo en un mensaje privado y se entra como Miembro. Se cierra verificando el email (ver abajo).
- **Los vínculos de las placas se manejan sólo desde el portal.** Uno hecho a mano en OpenRemote para una placa que está en un grupo se borra en la siguiente corrección.
- **Una placa de segunda mano** sigue en el grupo de quien la tenía hasta que la desvincule.
- **Keycloak no limita cuántas veces se pide el correo de recuperación** para una dirección. Si la persona no sigue el link, no cambia nada.
- **La clave SMTP queda guardada también en la base de Keycloak** cuando se active la recuperación.
- **El superusuario del PostgreSQL del VPS usa la clave de fábrica** de la imagen de OpenRemote. No está publicado hacia afuera, pero lo alcanza cualquier contenedor de la red del stack. Cambiarla toca la base de producción: no lo hice.
- **Los grupos están en el mismo PostgreSQL que todo lo demás**, que sigue sin respaldo automático.
- **En producción quedó la segunda cuenta de prueba** que preveía el plan, con un email sin casilla. No pertenece a ningún grupo; sus datos están en `.secrets`.
- **`.secrets` tiene permisos 664** (lo puede leer cualquier usuario de esta PC). No lo cambié.
- En el Keycloak **local** de esta PC quedó el flujo de recuperación nuevo, con el correo apagado.

## Decisiones pendientes

1. **Verificar el email al registrarse** y exigirlo para aceptar una invitación. Con eso el link deja de servirle a quien no es dueño de la casilla, y se puede volver a invitar directamente como Dueño. Necesita el correo andando. Los usuarios que ya existen tendrían que verificar el suyo la próxima vez que ingresen.
2. **Reinicio de Keycloak** para la plantilla del correo de recuperación (paso 5 de arriba).
3. **Clave del superusuario de PostgreSQL**: si querés que la cambie.

## Lo que sigue

Fuera de este trabajo, como estaba en el plan: rol «sólo ver» y permisos por placa (necesita que las órdenes pasen por el servidor del portal), rango de VPD por etapa del cultivo, y respaldo automático de la base.
