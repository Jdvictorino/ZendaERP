# Interfaz de Pedidos y facturas — reorganización

Fecha: 2026-12-04 · Rama: `interfaz-pedidos`

Pedido del dueño: "Revise de manera urgente la pantalla de gestión de pedidos y facturas, tiene botones duplicados, desorganizados y muy mala distribución de la pantalla y detalles. Usando las mejores prácticas de interfaces, reorganiza la misma, sin eliminar funcionalidades, solo haz un reajuste o relanzamiento de la interfaz en esa parte."

Alcance: `src/views/InvoicesViewSQL.jsx` (listado) y `src/components/modals/InvoiceDetailModal.jsx` (detalle, que el listado abre a página completa). Solo distribución y presentación: los manejadores, llamadas a la API, permisos, confirmaciones, impresión, pagos y flujos fiscales quedan iguales.

## 1. Inventario actual

### 1.1 Listado (`InvoicesViewSQL`)

| # | Elemento | Dónde | Acción / manejador | Condición |
|---|---|---|---|---|
| L1 | Título "Seguimiento de Pedidos y Facturas" | Encabezado | — | Siempre |
| L2 | Sucursal | Barra de filtros | `BranchFilter` → `setBranchId` (recarga `/invoices?branchId=`) | Según `BranchFilter` |
| L3 | Buscar "Número de pedido o cliente" | Barra de filtros | `setQ` (n.º de pedido **o** cliente, contiene) | Siempre |
| L4 | Estado (select único) | Barra de filtros | `setStatusFilter` (igualdad sin mayúsculas) | Siempre |
| L5 | Desde / Hasta | Barra de filtros | `setFromDate` / `setToDate` | Siempre |
| L6 | Limpiar + conteo "N de M pedidos" | Barra de filtros | `onClear` (todo, incluida la sucursal) | Con filtros activos |
| L7 | Encabezado "N° Pedido / Factura" | Tabla (≥lg) | clic: ordenar (con 180 ms de espera) · doble clic: ventana "Filtrar por pedido" (texto, contiene) con Limpiar/Cerrar | Solo escritorio |
| L8 | Encabezado "Cliente" | Tabla | clic: ordenar · doble clic: "Selecciona cliente" (igualdad exacta) | Solo escritorio |
| L9 | Encabezado "Fecha" | Tabla | clic: ordenar · doble clic: "Rango de fechas" Desde/Hasta | Solo escritorio |
| L10 | Encabezado "Total" | Tabla | clic: ordenar · doble clic: "Rango de montos" Mínimo/Máximo | Solo escritorio |
| L11 | Encabezado "Estado Factura" | Tabla | clic: ordenar · doble clic: casillas Facturado / Sin Facturar | Solo escritorio |
| L12 | Encabezado "Estado Pedido" | Tabla | clic: ordenar · doble clic: casillas de los estados presentes | Solo escritorio |
| L13 | Botón "Enviar" (sobre) | Fila (escritorio) | `handleOpenEmailModal(isBilled ? 'invoice' : 'quote', inv)` | Siempre |
| L14 | Botón "Facturar" | Fila (escritorio) | `setBillingOrder(inv)` → `BillingTypeModal` → `handleFacturar` de la vista | `!isBilled` |
| L15 | Botón "Gestionar" | Fila (escritorio) | `setSelectedInvoice(inv)` (abre el detalle) | Siempre |
| L16 | Tarjeta completa | Móvil | `div onClick` → `setSelectedInvoice` | Siempre |
| L17 | Icono sobre | Móvil | igual que L13 | Siempre |
| L18 | Icono archivo ("Facturar") | Móvil | igual que L14 | `!isBilled` |
| L19 | "No se encontraron registros" | Móvil | — | Lista vacía |

Problemas:
- **Duplicados:** rango de fechas en la barra (L5) y en la columna Fecha (L9), con la misma lógica; estado del pedido en la barra (L4, uno) y en la columna (L12, varios); filtro por n.º de pedido (L7) repite lo que ya hace Buscar (L3).
- **Ocultos:** los filtros de columna solo se abren con **doble clic**; la flecha ▾ sugiere un clic. Además las ventanas quedan dentro de un contenedor con `overflow-x-auto` y se recortan. En móvil no existen (no se puede filtrar por facturación, cliente ni monto).
- **Desorden:** el botón Facturar aparece en medio de Enviar y Gestionar, así que las columnas de botones saltan de una fila a otra. "Gestionar" no dice qué hace.
- **Accesibilidad:** la tarjeta móvil es un `div` con clic (no llega el teclado); el icono de archivo para "Facturar" no se entiende; los indicadores de orden son caracteres ↕↑↓ y no hay `aria-sort`; en escritorio una lista vacía queda en blanco.

### 1.2 Detalle (`InvoiceDetailModal`, a página completa)

| # | Elemento | Dónde | Acción / manejador | Condición |
|---|---|---|---|---|
| D1 | Migas "Pedidos/Facturas > Gestionar X" | Encabezado | — | `fullPage` |
| D2 | Flecha atrás (aria "Salir") | Encabezado | `onClose` | `fullPage` |
| D3 | Botón X "Cerrar" | Encabezado | `onClose` | Modal (no `fullPage`) |
| D4 | Título "Gestionar Pedido X" + "Factura: N" | Encabezado | — | Factura si `isBilled` |
| D5 | Ver Cotización | Barra superior | `generatePDF(invoice,'quote',…,'view')` | Siempre |
| D6 | Enviar por Correo (cotización) | Barra superior | `handleOpenEmailModal('quote')` | Siempre |
| D7 | Ver Factura (Carta) | Barra superior | `generatePDF(invoice,'invoice',…,'view')` | `isBilled` |
| D8 | Descargar Factura (Carta) | Barra superior | `generatePDF(…,'download')` | `isBilled` |
| D9 | Enviar por Correo (factura) | Barra superior | `handleOpenEmailModal('invoice')` | `isBilled` |
| D10 | Enviar por WhatsApp | Barra superior | `openWhatsapp(waUrl(…))`, deshabilitado sin teléfono | `isBilled` |
| D11 | Imprimir Ticket Térmico | Barra superior | `generateThermalReceiptHTML` + `printEscPosReceipt` | `isBilled` |
| D12 | Ver Nota de Crédito | Barra superior | `generatePDF(nota,'credit-note',…,'view')` | Hay nota de crédito asociada |
| D13 | Enviar por Correo (nota de crédito) | Barra superior | `handleOpenEmailModal('credit-note', nota)` | Idem |
| D14 | Ver Nota de Débito | Barra superior | `generatePDF(nota,'debit-note',…,'view')` | Hay nota de débito asociada |
| D15 | Enviar por Correo (nota de débito) | Barra superior | `handleOpenEmailModal('debit-note', nota)` | Idem |
| D16 | Cliente | Bloque de 3 columnas | — | Siempre |
| D17 | Estado del Pedido (select) | Bloque de 3 columnas | `updateStatus` | Deshabilitado si `!isBilled` (con aviso) |
| D18 | Estado del Pago + monto pagado | Bloque de 3 columnas | — | Siempre |
| D19 | Registrar Pago | Bloque de 3 columnas | `setShowPaymentModal(true)` → `PaymentModal` → `handlePaymentSuccess` | Habilitado si `isBilled && paymentStatus !== 'Pagado'` |
| D20 | Artículos: nombre, cantidad, importe, descuento por línea, notas, imágenes | Lista | — | Siempre |
| D21 | Editar notas / Guardar / Cancelar | Cada artículo | `setEditingNotes` / `handleSaveNotes` | Siempre |
| D22 | Miniaturas de diseño | Cada artículo | `setViewingImage` → `ImageViewerModal` (`div onClick`) | Si hay imágenes |
| D23 | Facturar Pedido | Pie | `setShowBillingModal(true)` → `BillingTypeModal` → `handleFacturar` del detalle (imprime y redime cupón) | `!isBilled` |
| D24 | Cancelar Pedido | Pie | `setConfirmAction({action:'cancel'})` → `ConfirmationModal` → `api.invoices.cancel` | `!isBilled && canManage` |
| D25 | Nota de Crédito (emitir) | Pie | `setShowCreditNoteModal(true)` | `isBilled && canManage && estado ∉ {Anulado, Cancelado}` |
| D26 | Nota de Débito (emitir) | Pie | `setShowDebitNoteModal(true)` | Idem |
| D27 | Eliminar (Admin) | Pie | `setConfirmAction({action:'forceDelete'})` → `ConfirmationModal` → `api.invoices.delete` | `isMasterUser` |
| D28 | Política "Redimir: Ambos / Al pagar / Al facturar" | Pie | `setCouponRedemptionPolicyState` | Siempre |
| D29 | Código cupón + Aplicar | Pie | `handleApplyCoupon` | Siempre |
| D30 | Quitar (cupón) | Pie | `handleRemoveCoupon` | Hay cupón aplicado |
| D31 | Subtotal, ITBIS, Descuento, Total del pedido | Pie | — | ITBIS y Descuento si > 0 |

Problemas:
- **Duplicados:** hasta **cuatro** botones con el mismo texto "Enviar por Correo" (D6, D9, D13, D15) que mandan documentos distintos; "Ver/Descargar" mezclados en la misma fila sin decir de qué documento; "Gestionar" repetido en migas y título.
- **Sin jerarquía:** hasta 11 botones en una sola fila (cinco de ellos rellenos en índigo), sin una acción principal. Las acciones más delicadas (anular, eliminar, notas fiscales) viven en el pie **junto al cupón** y a los totales, en la misma línea.
- **Distribución:** cupón, acciones destructivas y totales comparten el pie; el estado del pago está lejos de su botón principal cuando la factura está pendiente; cada artículo es una tarjeta coloreada con "Notas: Ninguna".
- **Accesibilidad:** select de estado sin etiqueta asociada; miniaturas como `div` con clic; enlace "Editar" sin decir qué artículo.

## 2. Nuevo diseño

Modo *Operate*: la pantalla sirve una tarea. Se mantiene el mundo visual existente (índigo, Inter, tokens `surface/line/ink`, `card`, `page-title`, `Button`, `badgeClass`, `FilterBar`, `EmptyState`). No hay rebranding.

Reglas:
- **Una acción principal por estado** (botón índigo relleno). El resto, secundario (borde) o en "Más acciones".
- **Cada documento con sus propias acciones**, en una sección "Documentos": se acaba el "Enviar por correo" repetido sin contexto.
- **Acciones delicadas separadas**: emitir notas, cancelar y eliminar van en el menú "Más acciones" del encabezado; cancelar y eliminar al final, separados por una línea y en rojo, con la misma confirmación de siempre.
- **Filtros en un solo lugar** (la barra de filtros), visibles también en móvil.
- Móvil: una columna, sin desplazamiento horizontal de página, objetivos táctiles de 44 px. Teclado: todo es `button`/`select`/`input` real; el menú sigue el patrón de botón de menú (Enter/Espacio/↓ abre, ↑↓ Inicio/Fin navegan, Esc cierra y devuelve el foco). Textos en español, solo la primera letra en mayúscula.

### 2.1 Listado

```
Pedidos y facturas
Factura pedidos, cambia su estado y envía los documentos al cliente.
┌ Filtros ──────────────────────────────────────────────────────────────┐
│ Buscar [n.º de pedido o cliente]  Sucursal  Facturación  Desde  Hasta │
│ [Más filtros]  → Cliente · Monto mínimo · Monto máximo                 │
│ Estado del pedido: (Todos)(Pendiente)(En Proceso)…   Limpiar · 12 de 40 │
└───────────────────────────────────────────────────────────────────────┘
┌ Tabla (≥lg) ──────────────────────────────────────────────────────────┐
│ N.º pedido ↕ │ Cliente ↕ │ Fecha ↕ │ Total ↕ │ Facturación ↕ │ Estado ↕ │      Acciones │
│ PED-12       │ Ana       │ 01/11   │ 1,000   │ Sin facturar  │ Pendiente│ [Facturar] [Enviar] [Abrir] │
└───────────────────────────────────────────────────────────────────────┘
Móvil: tarjeta = botón "Abrir pedido"; debajo [Facturar] [Enviar] de 44 px.
```

- Los encabezados solo **ordenan** (un clic, sin espera), con `aria-sort` e iconos de flecha.
- Botones de fila con orden fijo: Facturar (principal, solo sin facturar) a la izquierda; Enviar y Abrir siempre alineados a la derecha.
- Lista vacía: `EmptyState` en escritorio y en móvil.

### 2.2 Detalle

```
← Pedidos y facturas
Pedido PED-12   [Facturado] [En Proceso] [Pago: Pendiente]        Total RD$1,000.00
Factura B0100000012 · Ana Pérez                       [Registrar pago] [Más acciones ▾]
┌ Artículos (3) ─────────────────────────┐  ┌ Estado y pago ─────────────┐
│ Producto (2x)                RD$500.00 │  │ Estado del pedido [select]  │
│   Notas: …            [Editar notas]   │  │ Pago: Pendiente · Pagado …  │
│   Diseños: ▢ ▢                         │  └─────────────────────────────┘
│ …                                      │  ┌ Documentos ─────────────────┐
│ ─────────────────────────────────────  │  │ Cotización  [Ver] [Correo]  │
│ Cupón de descuento     Subtotal …      │  │ Factura     [Ver] [Descargar]│
│ [código][Aplicar]      ITBIS …         │  │   [Correo] [WhatsApp] [Ticket]│
│ Registrar uso [select] Total …         │  │ Nota de crédito [Ver][Correo]│
└────────────────────────────────────────┘  └─────────────────────────────┘
```

- Encabezado: volver (texto "Pedidos y facturas", reemplaza migas + flecha "Salir"), título "Pedido N", factura y cliente, insignias de facturación, estado y pago, total grande.
- Acción principal: **Facturar pedido** si no está facturado; **Registrar pago** si está facturado y no pagado (misma condición que antes habilitaba el botón). Cuando el botón estaba deshabilitado, ahora no se muestra.
- "Más acciones" (solo si tiene opciones): Emitir nota de crédito, Emitir nota de débito; separador; Cancelar pedido, Eliminar pedido (rojo).
- En móvil: encabezado → Estado y pago → Documentos → Artículos (con cupón y totales).

## 3. Mapa de cada acción: antes → después

| Antes | Después | Notas |
|---|---|---|
| L1 título | "Pedidos y facturas" + subtítulo | Texto |
| L2 Sucursal | Barra de filtros (igual) | — |
| L3 Buscar | Barra de filtros (igual) | Absorbe L7 |
| L4 Estado (uno) + L12 Estado Pedido (varios) | **Un solo control** "Estado del pedido": botones de alternar en la barra (uno o varios; "Todos" limpia) | Fusionados; usa `columnFilters.orderStatuses` |
| L5 Desde/Hasta + L9 rango de la columna Fecha | **Desde/Hasta** de la barra | Duplicado exacto, fusionado |
| L6 Limpiar + conteo | Igual | Limpia todo |
| L7 filtro n.º de pedido | **Buscar** (L3) | Buscar ya filtra por n.º de pedido |
| L8 filtro cliente (exacto) | "Más filtros" → Cliente | — |
| L10 rango de montos | "Más filtros" → Monto mínimo / máximo | — |
| L11 Facturado / Sin facturar | Barra: select "Facturación" (Todas / Facturadas / Sin facturar) | Marcar las dos casillas equivalía a "Todas" |
| L7–L12 ordenar | Clic en el encabezado (sin espera) | `aria-sort` |
| L13 / L17 Enviar | Fila: "Enviar" (aria "Enviar factura/cotización por correo") | Mismo manejador |
| L14 / L18 Facturar | Fila: "Facturar", primero a la izquierda | Mismo manejador (`handleFacturar` de la vista) |
| L15 / L16 Gestionar / tocar tarjeta | Fila: "Abrir" · móvil: la tarjeta es un botón "Abrir pedido N" | Mismo `setSelectedInvoice` |
| L19 vacío | `EmptyState` en escritorio y móvil | — |
| D1 + D2 migas y flecha | Botón "← Pedidos y facturas" | `onClose` |
| D3 X Cerrar (modal) | Igual | — |
| D4 título y factura | Encabezado: "Pedido N", "Factura N · cliente" | — |
| D5 Ver cotización | Documentos → Cotización → Ver | — |
| D6 Enviar cotización | Documentos → Cotización → Correo | aria "Enviar cotización por correo" |
| D7 / D8 Ver / Descargar factura (carta) | Documentos → Factura → Ver / Descargar | — |
| D9 Enviar factura | Documentos → Factura → Correo | aria "Enviar factura por correo" |
| D10 WhatsApp | Documentos → Factura → WhatsApp | aria "Enviar por WhatsApp", sigue deshabilitado sin teléfono |
| D11 Ticket térmico | Documentos → Factura → Imprimir ticket | aria "Imprimir ticket térmico" |
| D12 / D13 Nota de crédito | Documentos → Nota de crédito → Ver / Correo | — |
| D14 / D15 Nota de débito | Documentos → Nota de débito → Ver / Correo | — |
| D16 Cliente | Encabezado | — |
| D17 Estado del pedido | Tarjeta "Estado y pago" (con etiqueta) | Misma condición y aviso |
| D18 Estado del pago | Encabezado (insignia) y "Estado y pago" (pagado/total) | — |
| D19 Registrar pago | **Acción principal** del encabezado cuando aplica | Misma condición; se oculta en vez de deshabilitarse |
| D20–D22 Artículos | Tarjeta "Artículos": filas limpias; "Editar notas" por artículo; miniaturas como botones | Mismos manejadores |
| D23 Facturar pedido | **Acción principal** del encabezado si no está facturado | `handleFacturar` del detalle |
| D24 Cancelar pedido | Más acciones → Cancelar pedido (rojo, separado) | Misma confirmación |
| D25 / D26 Notas de crédito/débito | Más acciones → Emitir nota de crédito / débito | Mismo permiso |
| D27 Eliminar (Admin) | Más acciones → Eliminar pedido (rojo, separado) | Mismo `isMasterUser` y confirmación |
| D28–D30 Cupón | Pie de "Artículos", junto a los totales: "Cupón de descuento" | Política como "Registrar uso del cupón" |
| D31 Totales | Pie de "Artículos" | Mismos cálculos |

Nada se elimina. Duplicados fusionados: rango de fechas (L5 = L9), estado del pedido (L4 + L12), n.º de pedido (L7 → L3), migas + flecha (D1 + D2).

## 4. Observaciones para revisar (sin cambiar)

- "Facturar" desde el listado usa el `handleFacturar` de la vista (no imprime, no redime el cupón, no muestra mensaje de éxito); "Facturar pedido" desde el detalle sí imprime y redime. Se mantienen ambos como estaban; conviene unificarlos en otro cambio.
- El listado no le pasa `creditNotes`/`debitNotes` al detalle, así que las filas de notas en "Documentos" solo aparecen si alguien se las pasa.

## 5. Pruebas

- `test/invoicesLayout.spec.jsx`: con un administrador, cada acción del inventario se encuentra por su nombre accesible (abriendo "Más acciones" cuando hace falta), y "Enviar … por correo" aparece una sola vez por documento.
- Se mantienen `test/invoicesBranch.spec.jsx` y `test/whatsappButtons.spec.jsx`.
