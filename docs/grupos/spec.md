# Grupos e invitaciones — especificación

Aprobada el 7/12/2026. El orden de trabajo está en [plan.md](plan.md).

Qué se busca:

- Que quien tiene una placa pueda darle acceso a otras personas **sin compartir su cuenta**.
- Las personas se juntan en un **grupo**, que es además el dueño de las placas.
- Se invita **por email**, con un link de un solo uso. Quien lo recibe se registra (o ingresa) desde ese link y queda dentro del grupo.

No cambian el firmware ni la página de la placa. Cambian el portal, su servidor y la configuración del VPS.

## 1. Decisiones tomadas

| # | Decisión | Lo que se hace | Lo que se descartó |
|---|---|---|---|
| 1 | Nombre del concepto | **Grupo** | «Cultivo» o «Espacio»: más propios del rubro, pero atan el grupo a un lugar |
| 2 | Roles | **Dueño** y **Miembro** (ve y controla) | Sumar **Sólo ver**: ver la sección 9, es un cambio aparte |
| 3 | A quién le sirve el link | **Sólo a la cuenta con el email invitado**. Con correo, Keycloak verifica los emails y unirse lo exige; sin correo, eso protege del todo sólo si esa dirección ya tiene cuenta (ver la sección 14) | Link libre: entra quien lo tenga, aunque lo hayan reenviado |
| 4 | Servicio de correo | Uno de correo transaccional con SMTP. Falta elegirlo, abrir la cuenta y cargar los registros DNS que pida en `cc-lab.space`. Mientras tanto, y siempre como respaldo, el dueño copia el link y lo manda por donde quiera | Quedarse sólo con «Copiar link» |
| 5 | «Olvidé mi contraseña» | **Se activa**, con el mismo servicio de correo | Dejarlo como hoy (no existe) |

Sobre la 5: hoy cualquiera puede registrarse con un email ajeno, porque no se verifica. Si alguien lo hizo, la persona invitada no puede crear su cuenta ni recuperar esa; con «olvidé mi contraseña» la recupera sola.

## 2. Cómo es hoy

- Una placa se vincula a **una** cuenta con el código de 6 letras que muestra la placa. El vínculo vive en OpenRemote y lo crea el servidor del portal con su usuario de servicio (`ppc-linker`).
- Cada cuenta ve y maneja sólo sus placas. El portal lee y escribe directo en OpenRemote con la sesión de la persona.
- Cualquiera puede registrarse (Keycloak, con el email como usuario). No hay envío de correo de ningún tipo.
- El servidor del portal no guarda datos propios.

## 3. El grupo

Un grupo es un conjunto de **placas** y de **personas**. Quien está en el grupo ve sus placas.

- Cada placa vinculada pertenece a **un** grupo, siempre.
- Una persona puede estar en varios grupos, con un rol en cada uno.
- Un grupo tiene siempre al menos un dueño. Puede tener varios.
- **El primer grupo se crea solo**: al vincular la primera placa aparece «Placas de {nombre}», que se puede renombrar. Mientras alguien tiene un solo grupo y está solo en él, «Mis placas» se ve como hoy.

| Qué puede hacer | Dueño | Miembro |
|---|---|---|
| Ver las placas, su estado y su historial | Sí | Sí |
| Encender salidas, regar, cambiar los ajustes de riego | Sí | Sí |
| Ver quiénes están en el grupo (nombre y rol) | Sí | Sí |
| Ver el email de cada persona y las invitaciones pendientes | Sí | No |
| Salir del grupo | Sí, si queda otro dueño | Sí |
| Invitar, reenviar y anular invitaciones | Sí | No |
| Quitar personas y cambiar roles | Sí | No |
| Vincular, mover a otro grupo y desvincular placas | Sí | No |
| Renombrar el grupo; eliminarlo (sólo sin placas) | Sí | No |

Lo que cambia para las placas:

- **Vincular** con el código la suma a un grupo del que la persona es dueña. Si es dueña de varios, elige; si no es dueña de ninguno, se crea uno.
- **Desvincular** la saca del grupo: deja de verla todo el grupo y queda libre para vincularse de nuevo con su código.
- Una placa que ya está en un grupo ajeno no se puede vincular (como hoy con una cuenta ajena).

## 4. Invitaciones

### El recorrido

1. La dueña abre el grupo, elige **Invitar** y escribe el email. La persona entra como **Miembro**; cuando ya está en el grupo, la dueña la puede pasar a Dueño.
2. El servidor guarda la invitación y manda el correo. El portal muestra además el link con **Copiar link**, por si el correo no llega o prefiere mandarlo por otro lado. El link se ve **una sola vez**, al crearlo: el servidor no lo guarda.
3. La persona invitada abre el link y ve quién la invita, a qué grupo y con qué rol. **Abrir el link no acepta nada.**
4. Si no tiene sesión elige **Crear cuenta** o **Ya tengo cuenta**. Las dos pantallas son las de Keycloak, con el email ya cargado, y vuelven a la invitación.
5. Con sesión, toca **Unirme al grupo**. Desde ese momento ve las placas del grupo en «Mis placas».

### El link

`https://app.cc-lab.space/invitacion#<token>`

- El token son 32 bytes al azar. El servidor guarda sólo su **hash** (SHA-256): con la base en la mano no se puede armar un link.
- Va después del `#`: esa parte no viaja al servidor al abrir la página, así que no queda en registros ni en el túnel de Cloudflare. La página lo lee y lo manda por POST.
- Durante el paso por Keycloak el token se guarda en la pestaña, y al volver sigue el recorrido solo.

### Reglas

- Sirve **una vez** y vence a los **7 días**.
- Es para el email invitado: se une sólo la cuenta que tiene ese email (decisión 3). Con otra cuenta abierta, la página lo explica y ofrece salir. La comparación es estricta: un email que se ve igual pero no lo es (con un espacio invisible, o con letras de otro alfabeto) no pasa.
- **El link es personal.** Por eso el portal pide mandarlo en un mensaje privado.
- **Con correo, unirse exige el email verificado.** Keycloak verifica el email de cada cuenta (al registrarse, o al próximo ingreso si la cuenta es de antes) y el portal no deja unirse a una cuenta sin verificar: le pide confirmar su email y la devuelve a la invitación. Así el link sólo le sirve a quien lee esa casilla, y la dueña elige el rol al invitar: **Miembro** o **Dueño**.
- **Sin correo, se invita sólo como Miembro.** Como los emails no se verifican, si la dirección invitada todavía no tiene cuenta, quien consiga el link puede registrarse con ella y entrar. A un miembro la dueña lo ve en el grupo y lo quita; un dueño podría quitarla a ella. A Dueño se pasa después, desde «Personas».
- La dueña puede **anularla** o **reenviarla**. Reenviar genera un link nuevo y deja sin efecto el anterior. Sin correo configurado, el botón se llama **Link nuevo** y hace lo mismo: como el link no se guarda, es la forma de volver a tenerlo.
- Si quien invitó deja de ser dueño del grupo (lo pasan a miembro, lo quitan o sale), sus invitaciones pendientes quedan anuladas.
- Invitar dos veces al mismo email reemplaza la invitación pendiente. Invitar a quien ya está en el grupo avisa que ya está.
- Invitar no revela si ese email tiene cuenta en PPC.
- Contra el abuso (el sistema manda correo a direcciones que elige un usuario): sólo invita un grupo que **tiene al menos una placa**; hasta 20 invitaciones pendientes por grupo, 10 por hora por persona y 30 por hora por grupo, contando los reenvíos (los topes por hora no se recuperan anulando invitaciones ni eliminando el grupo); un grupo tiene hasta 50 personas; los nombres de grupo y de persona van al correo como texto, sin links y con largo acotado.

| Estado | Qué ve quien abre el link |
|---|---|
| Pendiente | La invitación, con el botón para unirse |
| Aceptada | «Esta invitación ya se usó». Si es la misma persona: «Ya sos parte de {grupo}» |
| Vencida | «Venció el {fecha}. Pedile a {quien invitó} que te mande otra» |
| Anulada o inexistente | «Esta invitación no existe o ya no sirve» |

### El correo

- Asunto: `{Nombre} te invitó al grupo «{grupo}» en PPC`.
- Dice quién invita (nombre y email), a qué grupo, con qué rol y hasta cuándo sirve; un botón **Ver la invitación**; y que si no la esperaba puede ignorarla.
- Texto plano y HTML. Responder el correo le escribe a quien invitó.
- Sin imágenes ni adjuntos, y con un solo link: el de la invitación. El nombre y el email de quien invita son los que esa persona cargó en su cuenta, y el correo lo dice.

## 5. Portal

- **Mis placas**: las placas agrupadas por grupo. Cada grupo muestra su nombre, cuántas personas tiene y, para los dueños, **Invitar**. Quien tiene un solo grupo y está solo en él ve la lista como antes, con **Invitar** arriba.
- **Grupo** (`/devices?grupo=<id>`):
  - Personas, con su rol; para los dueños, cambiar el rol y quitar.
  - Invitar (email; entra como Miembro); al crearla, el link con Copiar link.
  - Invitaciones pendientes (email, rol, vence), con Link nuevo (Reenviar, cuando hay correo) y Anular.
  - Renombrar el grupo y crear otro.
  - Placas del grupo, con Mover y Desvincular.
  - Salir del grupo; Eliminar grupo.
- **Invitación** (`/invitacion`): los estados de la sección 4 y el caso «entraste con otra cuenta», que ofrece salir y entrar con la del email invitado.
- **Vincular una placa**: quien es dueña de varios grupos elige a cuál va.
- Quitar a alguien, salir, desvincular y eliminar piden confirmación, con el mismo diálogo que hoy usa «Desvincular».

## 6. Servidor del portal

Todo pasa por el servidor del portal, que verifica la sesión y el rol en cada pedido.

| Ruta | Quién | Qué hace |
|---|---|---|
| `GET /api/groups` | Con sesión | Mis grupos: rol, placas y cantidad de personas |
| `POST /api/groups` | Con sesión | Crea un grupo; quien lo crea queda dueño |
| `PATCH` · `DELETE /api/groups/{id}` | Dueño | Renombrar · eliminar (sin placas) |
| `GET /api/groups/{id}/members` | Miembro | Personas del grupo |
| `PATCH` · `DELETE /api/groups/{id}/members/{cuenta}` | Dueño; cualquiera para salir | Cambiar rol · quitar o salir |
| `GET` · `POST /api/groups/{id}/invitations` | Dueño | Pendientes · invitar |
| `POST …/invitations/{inv}/resend` · `DELETE …/invitations/{inv}` | Dueño | Reenviar · anular |
| `POST /api/invitations/lookup` | Quien tiene el link | Datos para mostrar la invitación |
| `POST /api/invitations/accept` | Con sesión | Unirse |
| `POST` · `DELETE /api/devices/link` | Dueño | Como hoy, indicando el grupo |
| `PUT /api/groups/{id}/boards/{placa}` | Dueño de los dos grupos | Mover una placa |

Datos, en una base nueva (`ppc_portal`) dentro del PostgreSQL que ya existe:

| Tabla | Guarda |
|---|---|
| `groups` | Nombre, quién lo creó y cuándo |
| `group_members` | Grupo, cuenta (id de Keycloak), rol, desde cuándo, quién invitó. Copia del nombre y el email, que se actualiza cuando la persona entra |
| `group_boards` | Placa (id en OpenRemote, única) y grupo |
| `revoked_links` | Accesos a cortar en OpenRemote (placa y cuenta) que todavía no se cumplieron |
| `invitation_log` | Un renglón por link emitido (quién, de qué grupo, cuándo), para los topes por hora. No se borra con el grupo ni con la invitación; se limpia al día |
| `invitations` | Una fila por link emitido: grupo, email, rol, hash del token, estado (pendiente, aceptada, anulada), quién y cuándo la creó, vencimiento, quién y cuándo la aceptó. Una sola pendiente por grupo y email. Las anuladas se borran a los 7 días; las demás, a los 60 días de vencer |

## 7. OpenRemote y Keycloak

**OpenRemote no cambia.** Sigue decidiendo qué placas ve cada cuenta por sus vínculos; lo nuevo es que esos vínculos **se derivan del grupo**: cada persona queda vinculada a todas las placas de sus grupos.

- El servidor del portal los crea y los borra con `ppc-linker`, como hoy, cada vez que cambia un grupo.
- Además compara lo que debería haber con lo que hay y lo corrige (al cambiar algo y, cada tanto, cuando la persona entra). Si OpenRemote está caído en medio de un cambio, se completa solo al volver.
- Quitar a alguien le corta el acceso de verdad, no sólo en la pantalla: OpenRemote le niega las placas.
- Los vínculos de las placas que están en un grupo se manejan sólo desde el portal: uno hecho a mano en OpenRemote se borra en la siguiente corrección.

**Keycloak**: el registro y el ingreso siguen siendo los suyos. Se le pasa el email de la invitación para que la pantalla venga cargada (probado con el registro en el Keycloak local, 26.7.5). Con la decisión 5 se le configura el correo (el mismo servicio que usa el portal) y se activa «olvidé mi contraseña»:

- El link del correo sirve 30 minutos y una sola vez.
- Al seguirlo se cierran las demás sesiones de la cuenta, así quien hubiera entrado con la clave vieja queda afuera. Keycloak sólo las cierra si lo pide el formulario de clave nueva, y el de OpenRemote no lo pide: se hace con un paso agregado al final del flujo de recuperación. Pedir el correo no cierra nada.
- Para un email que no tiene cuenta, la pantalla contesta lo mismo y no se manda nada.
- El correo es propio, en español y con el aspecto del de las invitaciones (`infra/openremote/deployment/keycloak/themes/openremote/email`): reemplaza al de OpenRemote, que está en inglés.
- **Verificación de email** (con correo): al registrarse, Keycloak pide nombre y email, manda un correo para confirmarlo y, al seguir el link, pide elegir la contraseña. Una cuenta de antes, sin verificar, lo confirma en su próximo ingreso. El link sirve 24 horas y el correo es propio, como el de recuperación. El portal lee `email_verified` del token: con correo, unirse a un grupo lo exige.
- Todo lo configura `infra/openremote/poc/setup_keycloak.py`; sin datos de correo, la recuperación y la verificación quedan desactivadas.

## 8. Correo y VPS

- El portal manda el correo por **SMTP**, con cualquier proveedor: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` y `MAIL_FROM` en `infra/vps/.env`. La conexión va cifrada (STARTTLS, o TLS en el puerto 465).
- Si el envío falla o tarda más de 15 segundos, la invitación queda y la pantalla se lo avisa a quien invita, que tiene el link para mandarlo a mano. Además de los topes por persona y por grupo, el portal manda hasta 120 correos por hora entre todos (`MAIL_MAX_PER_HOUR`).
- **Sin SMTP configurado todo funciona igual, salvo el envío**: la dueña copia el link. Sirve para quien instale PPC en su propio servidor.
- Para que los correos no caigan en spam hay que cargar en el DNS de `cc-lab.space` los registros SPF, DKIM y DMARC que indique el proveedor (se cargan a mano en Cloudflare).
- Base `ppc_portal` con su propio usuario, creada como la de hawkBit (`db.sql` + `server.sh`). El portal aplica sus cambios de esquema al arrancar y usa pocas conexiones (el PostgreSQL tiene 50 en total).
- Dependencias nuevas del portal: `pg` y `nodemailer`.

## 9. Por qué «Sólo ver» queda para después

OpenRemote da permisos **por cuenta**, no por placa: una cuenta puede escribir en todas sus placas o en ninguna. Como el portal escribe directo en OpenRemote con la sesión de la persona, un rol «sólo ver» en un grupo se podría ocultar en la pantalla, pero no impedir de verdad.

Para hacerlo bien, las órdenes (salidas, riego, ajustes) tienen que pasar por el servidor del portal, que revisa el rol y escribe con un usuario de servicio. Es un cambio del camino de control de todas las placas, y conviene hacerlo y probarlo aparte.

## 10. Migración

- Cada cuenta que hoy tiene placas recibe un grupo «Placas de {nombre}» con esas placas, y queda como dueña.
- No se toca ningún vínculo: todos siguen viendo lo mismo que antes.
- Si una placa estuviera vinculada a más de una cuenta, la migración se detiene y lo informa.
- Se puede correr más de una vez sin duplicar nada.

## 11. Cómo se comprueba

- Una dueña invita a un email sin cuenta: la persona se registra desde el link, ve las placas del grupo y las puede manejar; no puede invitar ni desvincular.
- Lo mismo con una persona que ya tenía cuenta: ingresa y se une.
- El link no sirve dos veces, ni vencido, ni anulado, ni después de un reenvío.
- Con una cuenta de otro email no se une, y la página explica por qué.
- Al quitar a alguien, en menos de 10 segundos deja de ver las placas y OpenRemote le niega el acceso.
- El último dueño no puede salir ni bajarse el rol.
- Una placa vinculada a un grupo con varias personas la ven todas; al desvincularla no la ve nadie y se puede volver a vincular.
- Sin SMTP, la invitación funciona con «Copiar link».
- Los límites cortan: la invitación 11 en una hora y un grupo sin placas no invitan.
- Con OpenRemote caído al aceptar, la persona queda en el grupo y ve las placas cuando vuelve.
- Después de la migración, las cuentas que ya existían ven sus placas igual que antes.

## 12. Orden de trabajo

En detalle, con sus pruebas, en [plan.md](plan.md). Cada etapa va a producción cuando pasa las suyas.

1. Base de datos, grupos y migración, sin nada visible todavía.
2. Pantalla del grupo e invitaciones con «Copiar link»: todo el recorrido, sin correo.
3. Envío por correo y registros DNS.
4. «Olvidé mi contraseña» (decisión 5).

## 13. Fuera de alcance

Rol «sólo ver» y permisos por placa dentro de un grupo · avisos por correo que no sean la invitación · registro sólo por invitación (el registro abierto sigue) · grupos dentro de grupos · vista de conjunto o reglas por grupo · borrar la cuenta propia · portal en otros idiomas.

## 14. Límites conocidos

- Sin correo configurado, los emails de las cuentas no se verifican: el link de una invitación hay que cuidarlo, porque si la dirección invitada todavía no tiene cuenta, quien lo consiga puede registrarse con ella y entrar al grupo (como Miembro, que es como se invita sin correo). Con correo, Keycloak verifica los emails y unirse lo exige.
- Con la verificación, Keycloak pide la contraseña **después** de confirmar el email (así lo hace la 26.7.5 y lo recomienda). Si la persona abre el link del correo en otro navegador, elige la contraseña ahí y termina en una pantalla de Keycloak («Cuenta actualizada»): para unirse, vuelve a abrir la invitación e ingresa.
- Keycloak no pone tope a cuántas veces se puede pedir el correo de recuperación para una dirección: alguien puede hacerle llegar varios a otra persona. Si esa persona no sigue el link, no cambia nada.
- Una placa de segunda mano sigue en el grupo de quien la tenía hasta que la desvincule.
- Los grupos quedan en el mismo PostgreSQL que todo lo demás, que hoy no tiene respaldo automático.
