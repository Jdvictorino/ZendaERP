# Kits (combos de venta) — diseño

Proyecto 3 (inventario avanzado), parte 2 de 5. Rama `inventario-kits`, sobre `main` c016cdc (con el costo promedio, #61, ya desplegado).

## Intención
Vender combos ("Combo desayuno": pan + café + jugo; "Canasta navideña") como un solo producto, con precio propio, descontando de la existencia los productos que lo forman.

## Decisión del dueño (2026-11-28)
- **Ahora: combo de venta (opción 1).** El kit no tiene existencia propia. Al venderlo se descuentan sus componentes, y su costo es la suma de los costos de los componentes.
- **Después: kit armado por adelantado (opción 2).** El kit tendrá existencia propia, con una acción de "armar" que descuenta los componentes y sube la existencia del kit. **Los datos de esta parte deben servir para eso sin rehacerse.**

## Enfoques
1. **Tabla de componentes (elegido).** Un `Product` con `isKit` y una tabla `ProductComponent` (kit, componente, cantidad). La opción 2 reutiliza la misma tabla y solo agrega la acción de armar, más un indicador de si el kit lleva existencia propia.
2. **Lista de componentes en JSON dentro del producto.** Es más simple ahora, pero la opción 2 y las consultas (por ejemplo "¿en qué kits está este producto?") quedan difíciles. Descartado.

## Metas
- **Ficha del producto:** casilla "Es un kit (combo)" y un editor de componentes (buscar un producto y escribir la cantidad en su unidad base).
- **Venta de un kit:** en la misma transacción, por cada componente se descuenta `cantidad del componente × cantidad base de la línea`, con la misma regla de "Stock insuficiente" que hoy. El mensaje nombra el componente que falta y el kit. El kit no descuenta existencia propia.
- **Costo de la línea del kit:** `Σ costo del componente × cantidad del componente`, leído en la misma transacción. Va en `InvoiceItem.costPrice`, como pide la parte 1.
- **Registro de inventario:** una salida por componente, con la referencia de la factura y el motivo "Venta de kit «nombre»".
- **Anulación y nota de crédito con devolución:** la existencia vuelve a los componentes, no al kit, en la misma proporción.
- **Disponible del kit:** `min(floor(existencia del componente ÷ cantidad))` sobre sus componentes. Se muestra en la lista de productos y en el POS en lugar de la existencia.

## No metas
- Armar kits por adelantado (opción 2, después).
- Kits dentro de kits.
- Componentes con variantes o con empaque.
- Comprar kits (las órdenes de compra y la reposición los excluyen).
- Precio automático (el precio del kit lo pone el usuario).
- Importar y exportar kits por Excel.

## Anti-metas
- Que vender un kit deje un componente en existencia negativa.
- Que el costo del kit quede en 0 por no sumar los componentes.
- Que anular un kit no devuelva los componentes.

## Reglas
- Un kit debe tener al menos un componente. Las cantidades son mayores que 0 y respetan si el componente permite fracciones (misma regla de cantidades que la parte de unidades).
- Un componente no puede ser un kit ni el mismo kit, y no puede repetirse en el mismo kit.
- Un producto que ya está como componente en algún kit no puede convertirse en kit.
- Si un componente se desactiva, el kit no se puede vender. El mensaje nombra el componente.
- El kit conserva sus impuestos propios (`taxRate`, `isTaxable`) para la factura y el e-CF. El kit sale como una sola línea.
- **Pensando en la opción 2:** `Product.isKit` más una tabla separada. La existencia propia del kit queda sin usar por ahora (en 0). La opción 2 agregará un indicador para usarla.

## Datos
Migración `20261201000000_kits` (solo agrega):
- `products."isKit" BOOLEAN NOT NULL DEFAULT false`;
- tabla `product_components` con `id`, `kitId` → products (CASCADE), `componentId` → products (RESTRICT), `quantity DECIMAL(14,3)`, `@@unique([kitId, componentId])` e índice por `componentId`.

## Qué queda a quien construye
- Dónde va la función pura que expande una línea de kit en componentes (`expandKitLine`) y la que calcula el disponible.
- El diseño del editor de componentes, siguiendo el patrón del editor de empaques (`PackagingsEditor`).

## Respuestas a las preguntas del revisor (decisiones del diseñador)
1. **Foto de la receta en cada venta.** `InvoiceItem.kitComponents JSON NULL` = `[{ componentId, quantity }]` (cantidad por unidad de kit) al momento de vender. La anulación, el borrado de un pedido y la nota de crédito con devolución usan **esa foto**, no la receta actual. Así se puede editar un kit con ventas sin desajustar el inventario. La opción 2 también la aprovecha.
2. **Componentes con variantes:** se rechazan, en el editor y en el servidor ("«X» tiene variantes y no puede ser componente de un kit").
3. **El kit no puede tener empaques ni variantes:** se rechaza al guardarlo, y `validateInvoiceLines` rechaza una línea de kit con `packagingId` o `variantId`.
4. **Convertir un producto en kit** exige existencia 0, sin variantes ni empaques ("Para convertirlo en kit, deja su existencia en 0"). El ajuste manual de existencia (`PATCH /:id/stock`) sobre un kit responde 400 "Un kit no lleva existencia propia; ajusta sus componentes".
5. **"Desactivado"** = `status !== 'active'`.
6. **Componente con costo 0:** suma 0. No bloquea la venta, porque una bonificación o un regalo es válido. Lo que se evita es no sumar los componentes.
7. **Otras lecturas de existencia:** los kits se excluyen de las órdenes de compra, la reposición y las alertas de existencia baja. El valor del inventario no cuenta el kit (sus componentes ya están contados). Las listas y reportes de existencia muestran el **disponible** del kit. La importación y la exportación no cambian.
8. **Disponible:** lo calcula el **servidor** y lo devuelve como `available` en la lista de productos para los kits. El POS lo muestra y no deja agregar un kit con disponible 0. El servidor sigue teniendo la última palabra al vender.
