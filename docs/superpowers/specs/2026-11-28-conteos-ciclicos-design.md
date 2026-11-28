# Conteos cíclicos — diseño

Proyecto 3 (inventario avanzado), parte 3 de 5. Rama `inventario-conteos`, sobre `main` 58ab7c5 (con los kits, #63, sin desplegar).

## Intención
Contar físicamente una parte del inventario (una categoría, unos productos o todo), comparar con el sistema y corregir la existencia con su efecto contable. Hoy la única forma es el ajuste manual producto por producto: no deja rastro de un conteo, no registra nada en la contabilidad (y con el inventario permanente de la parte 1 eso descuadra la cuenta 1103), y además puede pisar una venta o una recepción simultánea.

## Decisión del dueño (2026-11-28)
Aprobó este diseño tal como se propuso ("continua"):
1. Crear un conteo: por categoría, por lista de productos o todos. Queda como "Conteo #12 – Bebidas".
2. Contar a ciegas en pantalla (PC o celular), con hoja imprimible.
3. Al cerrar, revisar las diferencias valoradas al costo promedio.
4. Un gerente o administrador lo aplica: ajusta la existencia y deja el historial con el motivo "Conteo #12".
5. Asiento: los faltantes van a gasto "Faltantes de inventario"; los sobrantes lo acreditan.
6. Una venta durante el conteo no aparece como faltante.
7. Los kits no se cuentan; se cuentan sus componentes.
8. Primero se arregla el ajuste manual que pisa movimientos simultáneos.

## Enfoques
1. **Existencia del sistema capturada al contar cada línea (elegido).** Cuando se guarda la cantidad contada de un producto, el servidor guarda en la misma petición la existencia que tenía el sistema en ese momento. Diferencia = contado − sistema al contar. Al aplicar, la existencia nueva = existencia actual + diferencia. Las ventas antes o después de contar esa línea quedan bien, y no depende de que todos los movimientos tengan registro de inventario.
2. **Foto de toda la existencia al crear el conteo + movimientos desde entonces (lo que se describió al dueño).** Necesita sumar los registros de inventario entre el inicio y el momento de contar cada producto. Si algún movimiento viejo no dejó registro, la diferencia sale mal. Es el mismo resultado que el enfoque 1 cuando todo tiene registro, con más código y más riesgo. Descartado; el resultado para el dueño es el que pidió.
3. **Congelar las ventas durante el conteo.** Un colmado no puede dejar de vender. Descartado.

## Metas
- **Ajuste manual seguro (primero):**
  - `PATCH /products/:id/stock` descuenta o suma de forma atómica dentro de la transacción (mismo patrón que `takeStock`: `updateMany` con `stock >= cantidad` para salida, `increment` para entrada) y el registro de inventario usa la existencia real antes y después.
  - `PUT /products/:id`: la ficha solo manda `stock` si el usuario lo cambió. Cuando viene, el servidor bloquea la fila (`SELECT … FOR UPDATE`) y registra el ajuste contra la existencia bloqueada, no contra la leída antes de la transacción.
- **Conteos** (pantalla nueva "Conteos de inventario" en el menú de Inventario):
  - Crear: alcance `todos` / `categoría` / `productos`. Entran los productos activos, sin kits; un producto con variantes entra como una línea por variante.
  - Un producto (o variante) no puede estar en dos conteos sin terminar. Al crear se rechaza con "N productos ya están en el Conteo #M".
  - Numeración por empresa: #1, #2…
  - Estados: `abierto` (se cuenta) → `en_revision` (cerrado para contar, se ven las diferencias) → `aplicado`; o `cancelado` desde `abierto` o `en_revision`. Desde `en_revision` se puede volver a `abierto`.
  - Contar: por línea se escribe la cantidad (respeta `allowFractions`). Se puede buscar por nombre, código o código de barras (un lector USB escribe el código y Enter). Una línea sin cantidad queda "Sin contar".
  - **A ciegas:** mientras está `abierto`, la API no devuelve la existencia del sistema ni la diferencia a nadie.
  - Hoja imprimible: producto, código, unidad y una casilla en blanco, en el orden de la pantalla.
  - Revisar (`en_revision`): por línea, sistema al contar, contado, diferencia y valor (diferencia × costo promedio actual). Totales de faltantes y sobrantes. Las líneas sin contar se listan aparte y no se ajustan.
  - Aplicar (solo admin y gerente), todo en una transacción:
    - por cada línea contada con diferencia ≠ 0, bloquea la fila del producto o de la variante, existencia nueva = actual + diferencia;
    - si alguna quedara negativa, no se aplica nada: "«X» quedaría en negativo; vuelve a contarlo";
    - registro de inventario por línea: tipo `entrada`/`salida`, motivo `Conteo #N`, `referenceType 'inventoryCount'`, `referenceId` = id del conteo;
    - guarda en cada línea el costo unitario usado y la diferencia aplicada, y en el conteo el total de faltantes y de sobrantes (2 decimales), quién lo aplicó y cuándo.
  - El costo promedio no cambia: un sobrante entra al mismo costo promedio.
- **Contabilidad:** cuenta nueva `5107 Faltantes de inventario` (gasto). Por cada conteo aplicado, en la fecha de aplicación:
  - faltantes: débito 5107, crédito 1103;
  - sobrantes: débito 1103, crédito 5107.
  - `sourceType: 'inventoryCount'`, referencia "Conteo #N". La contabilidad pide los conteos aplicados igual que pide las notas de crédito.
- **Celular:** la misma pantalla en el sitio web, usable a ancho de teléfono (una columna, cantidad grande).

## No metas
- Contar por almacén (parte 4) o por lote (parte 5).
- Programar conteos automáticos o por rotación (ABC).
- Escanear con la cámara del celular dentro del conteo (el lector USB sí sirve).
- Que el ajuste manual registre asiento contable (sigue como hoy; una entrada manual puede ser una compra registrada como gasto y se contaría dos veces).
- Importar conteos desde Excel.

## Anti-metas
- Que una venta durante el conteo salga como faltante.
- Que aplicar un conteo deje una existencia negativa o aplique a medias.
- Que quien cuenta vea la existencia del sistema.
- Que el mismo producto se ajuste dos veces por estar en dos conteos.

## Datos
Migración `20261202000000_conteos` (solo agrega):
- `inventory_counts`: `id`, `companyId`, `number INT` (único por empresa), `name`, `scope JSONB` (`{ type, categoryId?, productIds? }`), `status` (default `abierto`), `shortageValue DECIMAL(14,2)` y `surplusValue DECIMAL(14,2)` (nulos hasta aplicar), `createdById`, `appliedById`, `appliedAt`, `createdAt`, `updatedAt`.
- `inventory_count_lines`: `id`, `countId` → counts (CASCADE), `productId` → products (CASCADE), `variantId` → product_variants (CASCADE, nulo), `countedQty DECIMAL(14,3)` nulo, `systemQty DECIMAL(14,3)` nulo (existencia al guardar la cantidad), `countedById`, `countedAt`, `unitCost DECIMAL(14,4)` y `difference DECIMAL(14,3)` (nulos hasta aplicar). Único `(countId, productId, variantId)`.

## Permisos
- Ver, crear, contar, cerrar y volver a abrir: `rolesFor('products')` (admin, gerente, supervisor).
- Ver diferencias (`en_revision`), aplicar y cancelar: admin y gerente.
- La contabilidad lee los conteos aplicados con su permiso actual.

## Qué queda a quien construye
- Dónde va la lógica pura (calcular la diferencia, la existencia nueva y los totales; armar el asiento) y su forma exacta, con pruebas.
- El diseño de la pantalla, siguiendo los componentes de `src/components/ui/`.
- Cómo se genera el número del conteo sin choques (por ejemplo, máximo + 1 dentro de la transacción con bloqueo por empresa).

## Respuestas a las preguntas del revisor (decisiones del diseñador)
1. **Costo de una variante:** el costo promedio es del producto (`Product.costPrice`); una línea de variante usa ese costo.
2. **Existencia de una variante:** se ajusta solo `ProductVariant.stock`, igual que `takeStock` y `restoreStock`. El `stock` del producto padre no se toca.
3. **Historial de una variante:** `InventoryLog` no tiene `variantId`, así que el registro va al producto con el motivo `Conteo #N – <variante>`. No se cambia esa tabla.
4. **A ciegas** aplica a la pantalla y a la API del conteo. Quien cuenta ya puede ver la existencia en la lista de productos por su rol, y cambiar eso queda fuera de esta parte.
5. **Roles en revisión:** un supervisor que cierra el conteo ve el estado "En revisión" sin números. Solo admin y gerente pueden volver a abrirlo, para que nadie cambie un conteo después de la revisión sin un responsable. Al reabrir, las líneas conservan lo contado.
6. **`systemQty`** se vuelve a capturar cada vez que se guarda la cantidad de esa línea (al contar, al corregir o al recontar). Mientras está `abierto`, borrar la cantidad deja la línea "Sin contar".
7. **Valoración:** la revisión muestra el costo promedio del momento. Al aplicar se vuelve a leer dentro de la transacción y eso es lo que se guarda y se contabiliza.
8. **Costo 0:** se permite con valor 0. La revisión marca la línea como "Sin costo" para que se vea.
9. **Ajuste manual mientras hay un conteo abierto:** se permite. Es un movimiento más y la diferencia de la línea sigue bien, porque se aplica sobre la existencia actual.
10. **Cierre de período:** hoy no existe (llega en el proyecto 6). El asiento va en la fecha de aplicación.
11. **App web y celular:** es la misma app React. Las llamadas nuevas van en `src/api/client.js` como `inventoryCounts`.
