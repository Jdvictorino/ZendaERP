# Sucursales — diseño (PR B)

Proyecto 3 (inventario avanzado), parte 4 de 5, segundo PR. El PR A (almacenes, existencia por almacén y transferencias, #66) está desplegado con la app 1.1.24. Rama `inventario-sucursales`, sobre `main` 77c6e7e.

## Intención
Que una empresa con varias tiendas trabaje cada una como sucursal: sus cajeros y cajas, sus ventas y cierres, sus compras e inventario. Que un gerente de sucursal vea solo lo suyo, y que el dueño o el administrador vea todo y pueda filtrar por sucursal.

## Decisiones del dueño (2026-11-28/29)
1. Sucursales completas, en dos PR (este es el segundo).
2. Mismos precios en todas las sucursales.
3. **Un usuario asignado a una sucursal tiene limitado todo lo operativo (opción 2):**
   - ve solo su sucursal en ventas, pedidos, caja, compras, conteos, transferencias y envíos;
   - no ve la parte financiera de la empresa: cuentas por cobrar, cuentas por pagar, gastos, gestión fiscal (606/607) y contabilidad.
4. **La sucursal se marca en cada documento al crearlo (opción 1):** columna `branchId` en facturas, turnos de caja, órdenes de compra, conteos y envíos.

## Metas
- **Usuario:**
  - `User.branchId` es opcional. NULL quiere decir "Todas".
  - El admin lo asigna en "Gestionar usuarios", junto con el almacén de trabajo, que debe pertenecer a esa sucursal.
  - Un usuario con rol `admin` siempre ve todas, aunque tenga una sucursal asignada: la sucursal solo define dónde trabaja.
- **Alcance de la sucursal (servidor):** una función `branchScope(req)` devuelve el `branchId` que limita al usuario, o null.
  - Es null para quien no tiene sucursal o tiene rol `admin`.
  - Todas las listas y lecturas de documentos operativos filtran por ella, y todas las creaciones la aplican:
    - **facturas y pedidos:** lista, detalle, notas de crédito y débito, y reportes que se calculan con esa lista;
    - **turnos de caja:** lista, actual, abrir y cerrar;
    - **órdenes de compra:** lista, detalle, crear, editar, recibir y facturar;
    - **conteos;**
    - **transferencias:** las que salen de la sucursal o llegan a ella; solo se crean desde un almacén propio;
    - **envíos.**
  - Pedir un documento de otra sucursal responde 404, igual que uno de otra empresa.
- **Almacenes visibles:** un usuario limitado solo ve y elige los almacenes de su sucursal (POS, Pedidos, ajuste, órdenes de compra y conteos). En las transferencias puede elegir cualquier destino.
- **Existencia que ve un usuario limitado:** en la lista de productos y en la ficha, la existencia es la suma de los almacenes de su sucursal (sin el tránsito, que no está en ningún estante), en lugar del total de la empresa. El total de la empresa no se le muestra. Las alertas de existencia baja y la reposición usan esa misma suma.
- **Pantallas financieras:** un usuario limitado no las ve en el menú, y el servidor responde 403 en esas rutas: cuentas por cobrar, cuentas por pagar, gastos, gestión fiscal y contabilidad.
- **Cajas:**
  - cada caja de Configuración → Caja (`settings.cash.registers`) lleva `branchId`;
  - al abrir un turno, el turno guarda `branchId` (el de la caja, o el del usuario si no hay caja);
  - un usuario limitado solo ve y abre las cajas de su sucursal.
- **Sello de sucursal al crear:**
  - factura o pedido: la sucursal de su almacén;
  - turno: la de su caja o la del usuario;
  - orden de compra y conteo: la de su almacén;
  - envío: la de su factura.
- **Impresión:** el ticket (ESC/POS y HTML), la factura en PDF y la etiqueta de envío conservan los datos fiscales de la empresa y agregan debajo "Sucursal: <nombre> — <dirección> — <teléfono>". La línea se omite si la empresa tiene una sola sucursal. El e-CF (XML) no cambia.
- **Filtro por sucursal para quien ve todas:** en Facturas, reportes de ventas, cierres de caja (turnos), compras, conteos, transferencias y el dashboard, un selector "Sucursal: Todas | <cada una>" filtra en el servidor (`?branchId=`). Si un usuario limitado manda otro `branchId`, se ignora.
- **Llenado de datos:**
  - facturas, órdenes de compra y conteos con almacén → la sucursal del almacén;
  - sin almacén → la Principal;
  - turnos → la Principal;
  - envíos → la de su factura, o la Principal;
  - usuarios: los existentes quedan con "Todas" (NULL), aunque tengan almacén de trabajo, para que nadie pierda acceso al desplegar. El admin los asigna después.

## No metas
- Precios, ofertas, catálogo o clientes por sucursal.
- Secuencias de NCF o e-CF por sucursal (un solo RNC).
- Contabilidad por sucursal (centros de costo: proyecto 6).
- Mínimo y máximo por almacén (queda para después).
- Gastos marcados por sucursal.

## Anti-metas
- Que un gerente de sucursal vea ventas, existencias o documentos de otra sucursal por cualquier camino: lista, detalle, búsqueda, reporte o URL directa.
- Que un usuario existente pierda acceso al desplegar.
- Que el ticket deje de mostrar los datos fiscales de la empresa.

## Datos
Migración `20261204000000_sucursales`:
- `users."branchId"`, `invoices."branchId"`, `cash_shifts."branchId"`, `purchase_orders."branchId"`, `inventory_counts."branchId"` y `shipments."branchId"`: todas opcionales, con FK a `branches` (SET NULL) e índice `(companyId, branchId)` donde haya `companyId`;
- el llenado de la sección Metas.
- Las cajas viven en el JSON de configuración. Su `branchId` lo agrega la app al guardar; una caja sin `branchId` se trata como de la Principal.

## Compatibilidad
La app 1.1.24 no manda `branchId`. Como los usuarios existentes quedan con "Todas", nada cambia para ellos. Los documentos nuevos toman la sucursal de su almacén en el servidor.

## Qué queda a quien construye
- Dónde vive `branchScope` y cómo se reutiliza en cada ruta (una función de filtro por documento), con pruebas.
- Cómo calcula el servidor la existencia por sucursal para la lista de productos.
- El diseño de los selectores, con los componentes de `src/components/ui/`.

## Respuestas a las preguntas del revisor (decisiones del diseñador)
1. **Datos financieros en pantallas operativas.** Para un usuario limitado:
   - el dashboard oculta las tarjetas de cuentas por cobrar, gastos y utilidad, y las de ventas se calculan con su sucursal;
   - los reportes de ventas se filtran por su sucursal, y se ocultan las pestañas de utilidad, impuestos y antigüedad de cuentas por cobrar;
   - el estado de pago de una factura o de una orden de compra sí se ve, porque es parte del documento.
2. **Almacén de un usuario limitado.**
   - `resolveWarehouse` solo acepta almacenes de su sucursal; uno de otra sucursal responde 400 "Almacén no válido".
   - Si su almacén de trabajo falta o está inactivo, se usa el primer almacén activo normal de su sucursal (por nombre); si no hay ninguno, 400 "Tu sucursal no tiene un almacén activo".
   - Por eso un documento nuevo siempre tiene almacén y queda en la sucursal de quien lo crea.
3. **Documentos sin columna propia:**
   - notas de crédito y débito, cobros y recordatorios se filtran por su factura;
   - los movimientos de caja, por su turno;
   - las líneas de cualquier documento, por su documento;
   - la cola y los envíos de e-CF y el 606/607 son de gestión fiscal, así que no los ve;
   - las alertas siguen siendo de la empresa, pero las de existencia baja se calculan con la suma de su sucursal;
   - el historial de movimientos de un producto (inventory_logs) no tiene almacén y se sigue viendo completo. Se acepta y queda anotado: no muestra cantidades de otras sucursales por almacén, solo los movimientos.
4. **Transferencias entre sucursales:**
   - enviar y cancelar: usuarios de la sucursal de origen (o con "Todas");
   - recibir: usuarios de la sucursal de destino (o con "Todas");
   - el almacén de tránsito no pertenece a ninguna sucursal; la existencia por sucursal no lo cuenta, el total de la empresa sí.
5. **Cambiar la sucursal de un usuario:** si su almacén de trabajo no es de la sucursal nueva, el servidor lo borra (NULL) y se usa la regla de la respuesta 2. No se puede desactivar una sucursal con usuarios asignados ni con turnos abiertos (se agrega a los bloqueos existentes).
6. **Cajas:**
   - al guardar la configuración, el servidor valida que cada `branchId` de caja sea una sucursal activa de la empresa;
   - una caja sin `branchId` es de la Principal;
   - el turno guarda su `branchId` al abrirse (lo pone el servidor), así que uno abierto desde la 1.1.24 también queda marcado;
   - un usuario limitado puede cerrar los turnos de su sucursal.
7. **Roles:** ven todo el rol `admin` y el usuario maestro (`isAdmin`). Cualquier otro rol con `branchId` queda limitado, contador incluido.
8. **Existencia por sucursal:** las variantes se suman igual, por variante. La lista de productos (orden, filtros, "agotado") usa la cifra de su sucursal. El POS y Pedidos siguen validando con el almacén elegido.
9. **Selector "Sucursal":** uno por pantalla. Recuerda la última elección en ese equipo (localStorage, con try/catch); si falla, vuelve a "Todas".
10. **Impresión:** "una sola sucursal" cuenta las sucursales activas. La factura y el pedido se devuelven con `branch { name, address, phone }`, y el ticket lo toma de ahí, sin otra consulta.
