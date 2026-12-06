# Salones y barberías: diseño

Proyecto 7 de la hoja de ruta. El dueño lo adelantó el 2026-12-06: va antes que los proyectos 4, 5 y 6. Rama base: `main` 1.1.26.

## Intención
Que un salón de belleza o una barbería maneje su día con Zenda:
- un catálogo de servicios con su precio y su duración;
- citas y clientes que llegan sin cita, en la misma fila;
- cada barbero ve su fila en el celular, la atiende y puede cobrar;
- una TV en el local muestra la fila de cada barbero presente.

Hoy Zenda trata todo como un producto con existencia: un corte de pelo descontaría inventario, y no existen citas, turnos ni barberos.

## Decisiones del dueño (2026-12-06)
1. **Cómo llega el cliente:** con cita y sin cita, las dos cosas.
2. **Con quién:** el cliente elige un barbero ("con Juan") o "el primero libre". Cada barbero tiene su fila.
3. **Pantalla:** muestra una columna por cada barbero que marcó su entrada con el código QR.
4. **Cómo se entra a la fila:**
   - ahora: lo anota la caja o la recepción, o el cliente se anota solo con un QR en la puerta;
   - después (fase 2): reserva desde casa en una página web pública.
5. **Cómo se cobra:** en la caja (lo terminado queda pendiente de cobro) y también desde el celular del barbero.
6. **El efectivo que cobra el barbero:**
   - con un solo barbero, entra al turno de la caja principal;
   - con más de uno, cada barbero tiene su propio turno y su propio cuadre.
7. **Materiales:** un servicio puede descontar materiales del inventario (ejemplo: tinte = 1 tubo + 30 ml de oxidante). Se usa la misma lógica de los kits.
8. **Construcción:** todo dentro de Zenda. La app de escritorio lleva agenda, fila, catálogo y caja. El sitio web sirve tres páginas: la puerta, el celular del barbero y la TV. Hay 3 PRs, en este orden: (1) servicios y barberos, (2) fila y agenda, (3) puerta y TV.

## Enfoques considerados
1. **Elegido: Zenda más páginas web.** Las páginas del celular y de la TV salen del sitio `admin.zendaerp.online`, como ya hace el lector de códigos por celular (`/mobile-scanner`). Lo que pasa en vivo usa SSE, como `routes/scanner.js`.
2. **App nativa para los barberos:** descartada. Hay que publicarla en tiendas y mantenerla aparte, y una página web hace lo mismo.
3. **App nativa de Android TV ahora:** descartada por ahora. La página en el navegador de la TV da el mismo resultado. La app nativa queda como idea guardada y debe poder usar los mismos datos (ver fase 2).

**Condición de despliegue:** el sitio web se publica aparte de la OTA y necesita el sudo del dueño. Cada PR que cambie las páginas web necesita esa publicación.

## Metas

### PR 1: servicios y barberos
- **Servicio** (`Product.isService`):
  - un producto sin existencia propia, con `durationMinutes` (obligatorio, de 5 a 600);
  - no controla lotes y no tiene variantes;
  - no puede ser kit al mismo tiempo; si lleva materiales, se usa la misma tabla `ProductComponent` de los kits;
  - al venderlo no se revisa existencia del servicio, y sí se descuentan sus materiales, como en un kit (con lotes, unidades y fracciones, si el material los tiene);
  - aparece en el POS y en Pedidos como cualquier producto, sin "Ajustar stock";
  - su foto (`imageUrl`) es la imagen de referencia que muestra la TV.
- **Rol "Barbero"** (`role = 'barber'`):
  - un usuario de Zenda que solo ve la página de su celular;
  - tiene una sucursal (`User.branchId`), con la misma regla de las sucursales (#68);
  - en la app de escritorio solo entra a una pantalla que le indica usar su celular.
- **Entrada y salida con QR:**
  - cada sucursal tiene un **QR de entrada de barberos** (un token de la sucursal, que se puede regenerar), impreso o pegado en el local;
  - el barbero, con sesión en su celular, lo escanea: queda **presente** en esa sucursal y aparece en la pantalla;
  - al irse lo escanea otra vez, o toca "Salir": deja de estar presente;
  - lo que tenga en su fila pasa a "primero libre" (PR 2);
  - se guarda un registro de presencia: entrada y salida, para ver quién trabajó y cuánto.
- **Turno propio del barbero**, con el ajuste `salon.barberOwnShift` ("Cada barbero cuadra su propio dinero"):
  - **Encendido:**
    - al marcar la entrada se abre un `CashShift` del barbero (`userId` = barbero, sin caja), con monto inicial 0;
    - al marcar la salida, la página le pide contar el efectivo y cierra el turno con el mismo cuadre de hoy;
    - lo que cobra queda en su turno, porque `paymentsUpdate` ya usa el turno abierto de quien cobra.
  - **Apagado:**
    - lo que cobra el barbero queda en el turno abierto de la caja principal de su sucursal;
    - si no hay ninguno abierto: "La caja no está abierta; pide que la abran o cobra en caja".
  - **Valor por defecto:** se enciende solo al crear el segundo barbero de la empresa, y el administrador lo puede cambiar cuando quiera.
- **Activación del módulo:**
  - "Servicios y turnos" aparece si `businessType` es `salon` o `barberia`;
  - un administrador también lo puede encender en Configuración (`salon.enabled`).
  - Sin el módulo nada cambia: los servicios se pueden crear igual, porque sirven a cualquier negocio.

### PR 2: fila y agenda
- **Turno o cita** (tabla `service_tickets`):
  - empresa, sucursal y número del día (A-001);
  - cliente: `customerId` opcional, más nombre y teléfono;
  - barbero (`barberId` nulo = primero libre) y servicios elegidos;
  - estado: `waiting`, `in_service`, `done`, `charged`, `cancelled` o `no_show`;
  - `scheduledAt` (solo las citas), origen (`caja`, `puerta`, `web`), hora de llegada, `startedAt`, `finishedAt`, `invoiceId`.
- **Orden de la fila de un barbero:**
  1. las citas suyas cuya hora ya llegó (`scheduledAt <= ahora`), por hora;
  2. después los que esperan por él y los de "primero libre", por hora de llegada, mezclados.
  - Una cita no interrumpe un servicio que ya empezó.
  - "Primero libre" lo toma el primer barbero presente que toca "Siguiente".
- **Tiempo de espera estimado:** la suma de las duraciones de lo que va delante, más lo que le queda al servicio en curso. Lo ven la caja, el celular del cliente y la TV.
- **Agenda (escritorio):**
  - vista del día por barbero, con bloques según la duración de los servicios;
  - crear una cita revisa que el barbero esté libre en ese horario y no deja superponerlas;
  - cancelar, marcar "no vino" y mover una cita;
  - una cita también se puede pedir con "cualquiera" y se asigna al llegar.
- **Fila en la caja (escritorio):** la fila por barbero, anotar a un cliente que llega, cambiar de barbero, cancelar, y la lista de pendientes de cobro.
- **Celular del barbero:**
  - su fila con "Siguiente / Empezar" y "Terminar";
  - al terminar elige: **"Mandar a caja"** (queda `done`, pendiente de cobro) o **"Cobrar"**;
  - "Cobrar" crea la factura con los servicios del turno, permite agregar productos, consumidor final por defecto (con opción de RNC), y elige el método de pago;
  - usa la misma ruta de facturas, con su NCF o e-CF, sus materiales y sus permisos.
- **Cobro en la caja:** los turnos `done` aparecen como pendientes en el POS. Al cobrarlos se cargan sus servicios a la venta, y la factura queda ligada al turno, que pasa a `charged`.
- **Para las comisiones del proyecto 5:** cada línea de servicio de la factura guarda `barberId`, el que hizo el servicio, aunque lo cobre el cajero.

### PR 3: la puerta y la TV
- **QR de la puerta** (`/turno/<token de sucursal>`, página pública):
  - el cliente pone nombre y teléfono;
  - elige barbero (solo los presentes) o "primero libre", y los servicios;
  - recibe su número y ve en vivo su posición y su espera estimada;
  - puede cancelar su turno desde la misma página.
- **Pantalla de la TV** (`/pantalla/<token de sucursal>`, página pública de solo lectura, se actualiza en vivo):
  - una columna por barbero presente, con su nombre y su foto;
  - a quién atiende ahora, con el primer nombre y la inicial del apellido;
  - la foto grande del servicio en curso;
  - los siguientes 3 o 4, con su número y su espera;
  - una franja con los turnos de "primero libre".
- **Protección de las páginas públicas:**
  - el token de la sucursal se puede regenerar desde Configuración;
  - un límite de turnos abiertos por teléfono y de peticiones por IP;
  - la pantalla nunca muestra teléfonos ni apellidos completos.

## No metas (fase 1)
- La reserva desde casa en una página web pública (fase 2).
- Las comisiones de los barberos (proyecto 5); los datos quedan listos con `barberId`.
- Los recordatorios de cita por WhatsApp o correo (fase 2).
- El alquiler de silla con cobro de renta al barbero.
- La app nativa de Android TV.
- Una galería de cortes aparte de las fotos de los servicios.

## Fase 2 (guardada para después)
- **Reserva desde casa:** página pública con los servicios, el barbero y los horarios libres según la agenda. Crea un `service_ticket` con `scheduledAt` y origen `web`, y lo confirma por WhatsApp (wa.me) o por correo.
- **Recordatorios de cita** por WhatsApp o correo, reutilizando los recordatorios de cobro.
- **App nativa de Android TV:** consume el mismo canal en vivo y los mismos datos que `/pantalla`. El cliente elige su corte en grande, y cuando el barbero marca "Terminar", la pantalla pasa al siguiente.
- **Comisiones** por barbero (proyecto 5), desde `barberId` en las líneas.

## Anti-metas
- Que el efectivo cobrado por un barbero quede fuera de un turno de caja.
- Que un servicio descuente existencia de sí mismo, o que bloquee una venta por "stock insuficiente" del servicio.
- Que las páginas públicas muestren datos personales, o que dejen ver o tocar algo de otra empresa.
- Que los negocios que no son salones vean cambios en su app.

## Datos (cada PR trae su migración)
- **PR 1:**
  - `products."isService" BOOLEAN DEFAULT false` y `products."durationMinutes" INT NULL`;
  - `branches."staffQrToken"`, único;
  - tabla `staff_presence`: `id`, `companyId`, `branchId`, `userId`, `checkInAt`, `checkOutAt NULL`, `shiftId NULL`;
  - ajustes en `settings.salon` (`enabled`, `barberOwnShift`), sin migración.
- **PR 2:** tabla `service_tickets` (campos arriba); `invoice_items."barberId"` nulo.
- **PR 3:** `branches."publicQueueToken"`, único.

## Respuestas a las preguntas del revisor (decisiones del diseñador, para que el dueño las revise)
1. **Turno del barbero:**
   - Es un `CashShift` normal, sin cambiar la tabla: `userId` = barbero, `registerId` nulo y `branchId` = la sucursal donde marcó la entrada.
   - Se abre con la misma lógica de `POST /shifts/open`.
   - Un administrador o un gerente puede ver y cerrar el turno de un barbero desde Turnos de caja, por ejemplo si se le murió el celular o se fue sin marcar la salida.
   - No hay cierre automático.
   - Marcar la salida con el turno abierto obliga a contar el efectivo.
2. **Permisos:**
   - "Barbero" es un rol más de la lista, no un permiso aparte.
   - Hay una vista nueva en `permissions.js` (`salon-barber: ['barber', …]`).
   - El cobro desde el celular usa `POST /invoices` agregando esa vista a su `authorize`, más una regla: un barbero solo factura turnos suyos y productos.
   - No hay roles personalizados; si un administrador quiere que el barbero vea la agenda, le cambia el rol.
3. **Lo fiscal del cobro desde el celular:**
   - Es igual que en el POS: la misma secuencia de NCF o e-CF de la empresa y la `branchId` del usuario.
   - Por defecto es consumidor final, y con RNC usa la misma validación del RNC.
   - El e-CF se firma y se envía en el servidor, como hoy.
4. **Páginas web:**
   - Son rutas nuevas de la misma web que ya sirve `/mobile-scanner`: `/barbero`, `/entrada/<token>`, `/turno/<token>` y `/pantalla/<token>`.
   - Las páginas públicas usan un espacio de API nuevo sin sesión, `/api/public/salon/:token/...`. Solo resuelve la sucursal por su token, y nunca recibe un `companyId` del cliente.
   - El límite de peticiones usa `createWindowCounter`, como `scanner.js`.
5. **Sesión del barbero:**
   - Usa el mismo inicio de sesión y el mismo token de la app, y la sesión queda guardada en el celular.
   - El QR de la estación es una URL (`/entrada/<staffQrToken>`) que abre la cámara normal del celular.
   - Sin sesión, pide entrar y después marca la entrada.
6. **Cuando el barbero se va o no vino** (opción A, aprobada por el dueño con "procede" el 2026-12-06):
   - Los clientes sin cita que esperaban por él pasan a "primero libre".
   - Sus **citas no se mueven solas**: salen en la caja marcadas "Barbero ausente", para que alguien las reasigne o avise al cliente.
7. **Atrasos y fin del día:**
   - Una cita que no empezó 15 minutos después de su hora sale como "Atrasada". Sigue en la fila hasta que alguien marque "No vino".
   - Los turnos que siguen en espera de un día anterior se cierran como `no_show` la primera vez que se consulta la fila del día siguiente. Así no hace falta una tarea programada.
8. **Varios servicios y varios profesionales:**
   - Cada servicio del turno lleva su propio `barberId`, que por defecto es el del turno.
   - La caja lo puede cambiar por línea (ejemplo: el lavado lo hace un asistente).
   - La línea de la factura guarda ese `barberId`, y se permite cantidad mayor que 1.
9. **Materiales:** se descuentan al vender, igual que los kits, no al tocar "Terminar".
10. **Pantallas de inventario:**
    - Los servicios no salen en: alertas de existencia baja, valor del inventario, órdenes de compra y reposición, transferencias, conteos, lotes, Vencimientos, "Ajustar stock" e importar existencia.
    - Sí salen en las ventas, los reportes de ventas y las etiquetas de precio.
11. **"Cada barbero cuadra su propio dinero":**
    - Se enciende solo una vez, al crear el segundo barbero, y solo si el administrador nunca lo tocó.
    - Nunca se apaga solo.
    - Cambiarlo afecta las entradas siguientes; los turnos ya abiertos siguen hasta cerrarse.
12. **Límites de las páginas públicas:**
    - un máximo de 2 turnos abiertos por teléfono en la sucursal;
    - 20 peticiones por minuto por IP;
    - el teléfono es dominicano de 10 dígitos (809, 829 u 849), y el nombre es obligatorio.

## Qué queda a quien construye
- El diseño de las pantallas: agenda, fila en caja, celular del barbero, puerta y TV. Deben ser usables en un teléfono y en modo oscuro.
- Cómo se avisan los cambios en vivo (SSE, por sucursal).
- Cómo se numera el día (A-001), reiniciando cada día en la hora de República Dominicana.
