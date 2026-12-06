# Lotes y vencimientos — diseño

Proyecto 3 (inventario avanzado), parte 5 de 5. Rama `inventario-lotes`, sobre `main` 1.1.25 (con almacenes y sucursales desplegados).

## Intención
Que un negocio que vende productos con fecha de vencimiento (farmacia, colmado, distribuidora de alimentos) sepa qué tiene por vencer y qué venció, en cada almacén. Que al vender salga primero lo que vence antes, sin que el cajero tenga que pensar en eso.

## Decisiones del dueño (2026-12-04)
1. **Ahora, control de vencimientos (opción 1):**
   - los productos marcados con "Controla lotes" registran lote y vencimiento al entrar mercancía;
   - al vender se descuenta solo, primero lo que vence antes;
   - hay alertas de "por vencer" y "vencido";
   - las transferencias y los conteos llevan el lote.
2. **Después, trazabilidad completa (opción 2):** queda escrita abajo como fase 2. Los datos de esta fase deben servir para ella sin rehacerse.
3. **El lote es una dimensión más de la existencia por almacén (enfoque 1).**

## Enfoques
1. **El lote como columna de `warehouse_stock` (elegido).** Una tabla `lots` guarda el código y el vencimiento, y `warehouse_stock` gana `lotId`. Un producto con lotes tiene una fila por lote en cada almacén. Los disparadores del total, las transferencias, los conteos y la existencia por sucursal ya suman filas, así que nada se descuadra.
2. **Tabla de desglose aparte.** El código tendría que mantener dos tablas de acuerdo, con riesgo de que no cuadren. Descartado.

## Metas
- **Ficha del producto:** casilla "Controla lotes y vencimiento" (`Product.tracksLots`). Un kit no puede activarla; sus componentes sí. Funciona también con variantes: el lote es de la variante.
- **Lote:** tabla `lots` con `companyId`, `productId`, `variantId?`, `code` y `expiresAt` (fecha, obligatoria). Es única por `(productId, variantId, code)`. El mismo lote puede estar en varios almacenes.
- **Existencia:**
  - `warehouse_stock."lotId"` es opcional; NULL quiere decir "Sin lote";
  - la unicidad pasa a `(warehouseId, productId, variantId, lotId)` con `NULLS NOT DISTINCT` (Postgres 16), en lugar de los dos índices parciales actuales;
  - el disparador del total no cambia, porque ya suma por diferencia cualquier fila.
- **Al activar "Controla lotes"** en un producto con existencia, la existencia actual queda como "Sin lote" en cada almacén.
- **No se puede desactivar** mientras haya existencia en algún lote ("Este producto tiene existencia en lotes; ajústala a 0 antes").
- **Entradas de un producto con lotes**, siempre con código y vencimiento (si el código ya existe para ese producto se usa ese lote, y si el vencimiento escrito es otro se rechaza: "El lote X ya existe con vencimiento <fecha>"):
  - recepción de compra: cada línea lleva lote y vencimiento; una línea puede repartirse en varios lotes;
  - ajuste manual de entrada: lote existente o nuevo;
  - existencia inicial al crear el producto;
  - un sobrante en un conteo: va al lote de la línea contada.
- **Salidas (venta, kit, ajuste manual de salida y envío de transferencia):** se reparte automáticamente entre los lotes del almacén:
  - primero "Sin lote" (es la mercancía más vieja);
  - después por vencimiento, el más cercano primero;
  - **nunca de un lote vencido.**
  - Si no alcanza sin los vencidos, el error lo dice: "Stock insuficiente para "X" en <almacén>: hay N vencidas que no se pueden vender".
  - El ajuste manual de salida puede elegir un lote específico, incluso vencido, para dar de baja.
- **Foto de lotes en cada venta:** `InvoiceItem.lots` (JSON) = `[{ lotId, quantity }]`, también por componente en los kits. Las anulaciones, notas de crédito y borrados devuelven a esos mismos lotes. Si la factura es vieja y no tiene foto, se devuelve a "Sin lote". En esta fase no se muestra en pantalla; la fase 2 la usa.
- **Transferencias:** al enviar se reparte por lotes con la misma regla (sin vencidos) y se guarda el desglose en la línea (`lots` JSON). Al recibir entra a los mismos lotes en el destino.
- **Conteos:** un producto con lotes tiene una línea por cada fila lote/almacén con existencia, más "Sin lote" si la hay. La diferencia se aplica a ese lote. Un lote que no está en el conteo no se toca.
- **Alertas y vencimientos:**
  - Configuración (pestaña Inventario o Preferencias) tiene "Avisar antes del vencimiento: N días", 30 por defecto;
  - pantalla nueva **Gestión de Almacén → Vencimientos**: lotes con existencia, con producto, lote, vence, días, almacén y cantidad; filtros "Vencidos", "Por vencer" y "Todos", más el filtro por sucursal; el botón "Dar de baja" hace un ajuste de salida de ese lote con el motivo "Vencido";
  - el dashboard muestra la cantidad de productos con lotes vencidos o por vencer y lleva a esa pantalla;
  - un usuario de sucursal ve solo los almacenes de su sucursal (misma regla de PR #68).
- **POS y Pedidos:** la existencia disponible de un producto con lotes no cuenta los lotes vencidos.
- **Costo:** el costo promedio sigue siendo del producto, no por lote.

## No metas (fase 1)
- Elegir el lote a mano al vender, y mostrar el lote en la factura o el ticket (fase 2).
- Saber a qué clientes se vendió un lote (fase 2).
- Asiento contable por baja de vencidos: es un ajuste manual, que hoy no tiene asiento, y queda igual.
- Precio o costo por lote.
- Números de serie por unidad.

## Fase 2 — trazabilidad completa (guardada para después)
- El POS y Pedidos permiten elegir el lote de una línea; sin elegir, se reparte como en la fase 1.
- La factura, el ticket, el conduce y las notas de crédito muestran lote y vencimiento por línea, a partir de `InvoiceItem.lots`.
- Reporte "Ventas por lote": para un lote, qué facturas y clientes lo llevaron, con cantidades y fechas. Sirve para retirar del mercado un lote malo.
- La recepción de compra y las transferencias muestran el lote en sus impresos.
- Una nota de crédito con devolución puede elegir a qué lote vuelve.
- Bloqueo de un lote ("En cuarentena"): no se vende ni se transfiere hasta liberarlo.
- **Datos que la fase 1 ya deja listos:** `lots`, `warehouse_stock.lotId`, `InvoiceItem.lots` y `StockTransferLine.lots`. La fase 2 solo agrega pantallas, reportes y el estado de cuarentena en `lots`.

## Anti-metas
- Que se venda mercancía vencida sin que nadie lo decida.
- Que el total de un producto deje de ser la suma de sus filas por almacén y lote.
- Que una devolución entre a un lote distinto del que salió.
- Que los productos sin lotes cambien de comportamiento.

## Datos
Migración `20261205000000_lotes`:
- columna `products."tracksLots" BOOLEAN NOT NULL DEFAULT false`;
- tabla `lots` (`id`, `companyId`, `productId` CASCADE, `variantId?` CASCADE, `code`, `expiresAt DATE`, `createdAt`), única por `(productId, variantId, code)` con `NULLS NOT DISTINCT`, con índice `(companyId, expiresAt)`;
- en `warehouse_stock`, columna `"lotId"` (FK a `lots`, NO ACTION: como en almacenes, se revisa al final de la sentencia y el borrado en cascada de un producto o una empresa no choca); se quitan los dos índices únicos parciales y se crea el único `(warehouseId, productId, variantId, lotId) NULLS NOT DISTINCT`;
- columnas JSON opcionales `invoice_items."lots"` y `stock_transfer_lines."lots"`;
- columna `inventory_count_lines."lotId"` opcional (FK a `lots`, CASCADE); se quita el único `(countId, productId, variantId)` y se crea `(countId, productId, variantId, lotId) NULLS NOT DISTINCT` (una línea por lote);
- en settings, `inventory.expiryWarningDays` (JSON, sin migración).

## Qué queda a quien construye
- Cómo se reparte una salida entre lotes dentro de `warehouseStock.js` (función pura de reparto con pruebas, y bloqueo de las filas en orden).
- El diseño de las pantallas de lote en la recepción, el ajuste y Vencimientos.

## Respuestas a las preguntas del revisor (decisiones del diseñador)
1. **Campo de existencia en la ficha de un producto con lotes:**
   - `PUT` del producto o de la variante con `stock` responde 400 "Este producto controla lotes; usa Ajustar stock o la recepción de compra";
   - al crear el producto, la existencia inicial pide lote y vencimiento.
2. **Cuándo está vencido un lote:** cuando `expiresAt < hoy`, con "hoy" en la fecha de República Dominicana (America/Santo_Domingo), así que un lote se puede vender el mismo día que vence. Una sola función calcula "hoy (RD)" y se pasa como parámetro a SQL y a JS.
3. **Dónde no cuenta lo vencido:**
   - El total incluye lo vencido en todas partes: `Product.stock`, valor del inventario, alertas de existencia baja, reposición y existencia por sucursal.
   - Solo la **venta** lo deja fuera: el reparto, `warehouseStock` y `warehouseAvailable` del POS y Pedidos, y el disponible de los kits.
   - Lo vencido se ve en la pantalla Vencimientos y en el dashboard.
4. **Devoluciones a proveedor y anulación de recepciones:** hoy no existen. Si quien construye encuentra un camino que saca mercancía recibida, usa el reparto normal y lo reporta.
5. **Forma de `InvoiceItem.lots`:** plana, `[{ productId, variantId, lotId, quantity }]`, con `lotId` null para "Sin lote", tanto para una línea simple como para los componentes de un kit (`productId` dice qué componente). Al devolver, cada entrada vuelve a su lote. Si una línea no tiene foto (factura vieja o componente que pasó a controlar lotes después), vuelve a "Sin lote".
6. **Corregir un lote:** admin y gerente pueden corregir el código y el vencimiento desde Vencimientos (`PUT /lots/:id`), siempre que el código no se repita para ese producto.
7. **Dar de baja:**
   - propone toda la cantidad de esa fila y se puede cambiar;
   - queda como registro de inventario con el motivo "Vencido" (campo `reason` que ya existe), `referenceType 'lot'` y `referenceId` el id del lote.
8. **Transferencias:** la recepción es completa (como en el PR A) y solo se cancela en borrador, así que no hay vuelta desde el tránsito. El tránsito guarda filas por lote y recibir usa `lots` de la línea.
9. **Importación desde Excel:**
   - no cambia la existencia de un producto que controla lotes; esa fila sale con el aviso "Controla lotes; usa la recepción o un ajuste";
   - un producto nuevo importado no controla lotes.
