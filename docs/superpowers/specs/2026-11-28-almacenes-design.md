# Almacenes y sucursales — diseño (PR A: almacenes)

Proyecto 3 (inventario avanzado), parte 4 de 5. La parte se divide en dos PR:
- **PR A (este documento):** almacenes, existencia por almacén y transferencias.
- **PR B (después, con su propio diseño):** sucursales. Usuarios y cajas por sucursal, facturas y reportes por sucursal, dirección de la sucursal en la factura, y un gerente de sucursal que solo ve la suya.

Rama `inventario-almacenes`, sobre `main` 5c0e67a (1.1.23 desplegada).

## Intención
Que un negocio con bodega y tienda, o con varias sucursales, sepa cuánto hay en cada lugar, venda desde el lugar correcto y mueva mercancía entre lugares con rastro. Hoy cada producto y cada variante tiene un solo número de existencia para toda la empresa.

## Decisiones del dueño (2026-11-28)
1. **Sucursales completas** (opción 2), en dos PR: primero almacenes y después sucursales.
2. **Mismos precios en todas las sucursales:** un catálogo y una lista de precios.
3. **Existencia guardada en una tabla por almacén** (opción 1). La base de datos mantiene sola el total por producto, con un disparador, para que las pantallas que leen el total sigan funcionando sin tocarlas.
4. Aprobado en la conversación: las empresas existentes quedan con una sucursal "Principal" y un almacén "Principal" con toda su existencia; las transferencias pasan por "en tránsito"; los conteos son por almacén; las compras se reciben en el almacén de la orden; el costo promedio sigue siendo de toda la empresa (una cuenta 1103); las secuencias de e-CF siguen siendo de la empresa (un RNC).

## Enfoques (existencia)
1. **Tabla por almacén con total mantenido por la base de datos (elegido).** `warehouse_stock` es la verdad. Un disparador recalcula `products.stock` y `product_variants.stock` como la suma de los almacenes. Los lectores del total (alertas, valor, reportes, importación, respaldo, lista) no cambian. Otro disparador rechaza cualquier escritura directa a esas columnas: un camino que se quedó sin convertir falla con error en vez de descuadrar.
2. **Tabla por almacén sin total guardado.** Habría que tocar cada lector del total. Descartado: PR mucho más grande.
3. **Total mantenido por el código.** Un camino olvidado descuadra sin aviso. Descartado.

## Metas
- **Sucursal y almacén:**
  - Modelo `Branch`: nombre, dirección, teléfono y `isActive`. En este PR solo se usa como dueño de los almacenes.
  - Modelo `Warehouse`: nombre, `branchId`, `type` (`normal` o `transito`) y `isActive`.
  - Cada empresa tiene un almacén `transito` de sistema que no se muestra en los selectores.
- **Migración de datos:** por cada empresa crea la sucursal "Principal", el almacén "Principal" y el almacén de tránsito. Copia a `warehouse_stock` la existencia actual de cada producto (sin variantes) y de cada variante. El total queda igual.
- **Existencia por almacén:** tabla `warehouse_stock (warehouseId, productId, variantId NULL, quantity DECIMAL(14,3))`, única por `(warehouseId, productId, variantId)`. Cada movimiento suma o resta de forma atómica en su fila, con el mismo patrón de `takeStock` (`quantity >= cantidad` para salidas). Si la fila no existe, se crea.
- **Qué almacén usa cada operación:**
  - **Venta, en POS y Pedidos:** el "almacén de trabajo" del usuario. La factura guarda `warehouseId`.
  - **Anulación, borrado de pedido y nota de crédito con devolución:** devuelven al `warehouseId` de la factura. Una factura vieja sin almacén devuelve al Principal.
  - **Recepción de compra:** al `warehouseId` de la orden. Se elige al crearla y, por defecto, es el almacén de trabajo.
  - **Ajuste manual:** al almacén que se elija en el modal (por defecto, el de trabajo).
  - **Existencia inicial al crear un producto o una variante, e importación desde Excel:** al almacén de trabajo.
  - **Conteo:** el conteo pertenece a un almacén. El sistema al contar, la aplicación y el chequeo de solapamiento son por almacén.
  - **Venta en cola sin conexión** (`offlineQueue`): guarda el almacén al encolar, no al enviar.
- **Almacén de trabajo:**
  - `User.warehouseId`, opcional. Sin valor, se usa el Principal.
  - Admin y gerente pueden cambiar el almacén en el POS y en Pedidos con un selector. Los demás roles venden desde el suyo.
  - El administrador asigna el almacén de cada usuario en "Gestionar usuarios".
- **Transferencias:**
  - Modelo `StockTransfer`: número por empresa, origen, destino, estado y líneas (producto, variante y cantidad en unidad base).
  - Estados: `borrador` → `enviada` → `recibida`, o `cancelada` desde `borrador`.
  - **Enviar:** pasa la mercancía del origen al almacén de tránsito, todo o nada, con "Stock insuficiente" nombrando el producto.
  - **Recibir:** pasa la mercancía del tránsito al destino.
  - Cada paso deja un registro de inventario por línea, con el motivo `Transferencia #N` y `referenceType 'stockTransfer'`.
  - Origen y destino deben ser distintos, activos y no de tránsito. Los kits no se transfieren.
  - Permisos: `rolesFor('products')` para todo, y admin o gerente para cancelar.
- **Kits:** el disponible en el POS y en Pedidos se calcula con la existencia del almacén de trabajo. La lista de productos usa el total.
- **Pantallas:**
  - **Configuración:** sección "Sucursales y almacenes" (admin y gerente) para crear y editar sucursales y almacenes, y desactivarlos. No se borra un almacén con existencia ni el Principal.
  - **Ficha del producto:** existencia por almacén (solo lectura) y el total.
  - **POS y Pedidos:** muestran y validan la existencia del almacén de trabajo, y un selector para admin y gerente.
  - **Ajuste de existencia y orden de compra:** selector de almacén.
  - **Conteos:** selector de almacén al crear.
  - **Gestión de Almacén → "Transferencias":** lista, crear y enviar o recibir.
- **Compatibilidad con la app 1.1.23:** si un cuerpo llega sin `warehouseId`, el servidor usa el almacén de trabajo del usuario. Sigue funcionando sin cambios.

## No metas (PR A)
- Asignar usuarios y cajas a una sucursal, facturas y reportes por sucursal, dirección de la sucursal en la factura y la vista limitada del gerente (PR B).
- Mínimo y máximo por almacén: las alertas y la reposición siguen con el total de la empresa y el mínimo y máximo del producto.
- Recibir una transferencia en parte o con diferencias: se recibe completa y la diferencia se corrige con un ajuste o un conteo.
- Costo distinto por almacén.
- Asiento contable por transferencia: es la misma cuenta 1103.
- Lotes y vencimientos (parte 5).

## Anti-metas
- Que el total de un producto deje de ser igual a la suma de sus almacenes (el de tránsito incluido).
- Que una venta descuente de un almacén distinto al de su factura, o que una anulación devuelva a otro.
- Que una transferencia deje mercancía a medias entre origen y destino.
- Que un camino viejo escriba la existencia directo en el producto sin pasar por un almacén.

## Datos
Migración `20261203000000_almacenes`:
- tablas `branches`, `warehouses`, `warehouse_stock`, `stock_transfers` y `stock_transfer_lines`;
- columnas opcionales `users."warehouseId"`, `invoices."warehouseId"`, `purchase_orders."warehouseId"` e `inventory_counts."warehouseId"`;
- el llenado de datos de la sección Metas;
- las funciones y disparadores de total y de protección.
  - El disparador de total recalcula, para el producto o la variante de la fila que cambió, la suma de `warehouse_stock`.
  - El de protección rechaza `UPDATE` o `INSERT` de `stock` en `products` y `product_variants` cuando no viene del disparador de total (`pg_trigger_depth() = 0`) y el valor cambia.

## Permisos
- Sucursales y almacenes: ver `rolesFor('products')`; crear, editar y desactivar admin y gerente.
- Transferencias: `rolesFor('products')`; cancelar admin y gerente.

## Qué queda a quien construye
- Cómo recibe la app la existencia del almacén de trabajo (por ejemplo, `GET /products?warehouseId=` devuelve `stock` del almacén y `totalStock`, o una lista por almacén). La regla: el POS y Pedidos muestran y validan el almacén de trabajo, y la ficha muestra el desglose.
- La función compartida que mueve existencia en `warehouse_stock` (sumar, restar con chequeo, pasar entre almacenes), con pruebas.
- El diseño de las pantallas, con los componentes de `src/components/ui/`.

## Respuestas a las preguntas del revisor (decisiones del diseñador)
1. **`PUT /products/:id` con `stock`:**
   - En la ficha, la existencia solo se escribe al crear (va al almacén de trabajo). Al editar se muestra el total y el desglose en solo lectura; los cambios se hacen con "Ajustar stock".
   - Si un cliente viejo (1.1.23 solo la manda cuando cambió) envía `stock` en un PUT, el servidor aplica la diferencia contra el total actual al almacén de trabajo. Si ese almacén quedara negativo, responde 400 "Stock insuficiente en <almacén>".
   - El PUT de una variante sigue la misma regla.
   - El respaldo solo exporta, no restaura existencia.
2. **Migración:**
   - Se acepta la ventana corta de mantenimiento del despliegue (el contenedor se reinicia), en una hora de poco movimiento.
   - Orden dentro de la migración: tablas → llenado → disparadores. Todo corre en la misma transacción de la migración.
   - Si el almacén de trabajo de un usuario está inactivo o no existe, se usa el Principal.
3. **Negativos:** no se agrega `CHECK (quantity >= 0)`. Los valores viejos se copian tal cual, y el ensayo en el servidor reporta si hay negativos. Las salidas nuevas siguen exigiendo `quantity >= cantidad`.
4. **Variantes:**
   - Mismo significado que hoy: `products.stock` = suma de las filas con `variantId` NULL, y `product_variants.stock` = suma de las filas de esa variante.
   - Un producto con variantes mueve existencia por variante, igual que `takeStock`.
   - La unicidad debe cubrir el NULL (por ejemplo, dos índices únicos parciales).
5. **Tránsito:** cuenta en el total. Es mercancía de la empresa y así el valor del inventario cuadra con la 1103. Las alertas usan el total, como hoy.
6. **Kits:** los componentes salen del almacén de la factura y vuelven a él. Si el almacén de trabajo no tiene un componente, el kit no está disponible ahí; no se toma de otro almacén. La lista de productos y los reportes muestran el disponible con el total.
7. **Venta sin conexión:** al sincronizar, si falta existencia falla igual que hoy y queda en la cola con su mensaje. Un almacén inactivo sigue aceptando movimientos de documentos ya creados (ventas en cola, anulaciones, recepciones de órdenes existentes, transferencias enviadas); solo deja de aparecer para elegirlo en documentos nuevos. El catálogo sin conexión guarda la existencia del almacén de trabajo.
8. **Conteos:** un conteo abierto antes de la migración queda en el Principal. El solapamiento se revisa solo dentro del mismo almacén. El sistema al contar se toma del almacén del conteo.
9. **Transferencias:**
   - El número es secuencial por empresa, con el mismo bloqueo advisory que los conteos.
   - Una línea de un producto con variantes lleva variante.
   - Los kits no se transfieren; sus componentes sí.
10. **Desactivar:**
    - No se puede desactivar un almacén con existencia distinta de 0, con transferencias `enviada` desde o hacia él, con un conteo abierto, o con órdenes de compra `enviada`/`parcial` que lleguen a él.
    - El de tránsito y el Principal no se desactivan.
    - Los usuarios con un almacén desactivado pasan a usar el Principal.
11. **Prueba de los disparadores:** como no hay pruebas contra base de datos, el PR incluye un script SQL de comprobación. Se corre en el servidor contra una base desechable y nueva, con todas las migraciones aplicadas; los datos de producción no salen del servidor.
