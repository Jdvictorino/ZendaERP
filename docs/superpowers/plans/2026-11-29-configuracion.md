# Configuración — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reorganizar Configuración en grupos, con una pieza por pestaña y guardado por pestaña, y corregir los errores encontrados, empezando por el correo.

**Architecture:**
- `SettingsViewSQL.jsx` queda como contenedor y cada pestaña vive en `src/components/settings/`.
- Un hook `useUnsavedGuard` lleva los cambios sin guardar.
- En el servidor: cifrado de la contraseña SMTP, tiempos de espera del correo y validación del modo de pedidos.

**Tech Stack:** React 19 + Vite, Express 4 + Prisma 5.22 (ESM), Vitest.

**Spec:** `docs/superpowers/specs/2026-11-29-configuracion-design.md`

## Global Constraints
- Todo texto visible va en español, con mayúscula solo al inicio de las etiquetas.
- **Grupos y pestañas, en este orden exacto:**
  - General: Preferencias.
  - Ventas y caja: Cajas y terminales, Impresora de tickets, Modo de pedidos.
  - Clientes y cobro: Categorías y precios, Condiciones de pago, Recordatorios de cobro.
  - Fiscal: Talonarios NCF, Configuración e-CF, Retenciones.
  - Inventario: Sucursales y almacenes (solo admin y gerente).
  - Integraciones: Correo (SMTP).
- **Guardar:** cada pestaña manda solo sus campos. El aviso de salida es "Tienes cambios sin guardar en <pestaña>. ¿Salir sin guardar?".
- **Sin permiso de edición:** campos deshabilitados y la nota "Solo un administrador puede cambiar estas opciones".
- **Permisos:** no cambian. Las rutas del servidor siguen con los mismos `authorize`, más los cambios del correo de la Tarea 2.
- **Cifrado:** AES-256-GCM con la clave de `process.env.SETTINGS_KEY` (32 bytes en base64 o hex) y el prefijo `enc:v1:`. Sin clave, se guarda en claro y el log avisa una vez.
- **Pruebas por archivo:** `NODE_OPTIONS=--localstorage-file=$TEMP/ls.json npx vitest run <archivo>`. Si una prueba falla por `localStorage` de Node 26, usar `NODE_OPTIONS=--no-experimental-webstorage`. Build: `npx -y node@22 node_modules/vite/bin/vite.js build`.
- Commits con rutas explícitas.

## Review Focus
1. Guardar "Correo" no toca categorías, cajas ni talonarios, y guardar "Cajas" no borra un cambio sin guardar en "Correo". → Tarea 1.
2. Un cliente con SMTP configurado manda la factura por el servidor, no por mailto. → Tarea 2.
3. La contraseña del correo nunca sale en GET /settings ni en otra respuesta, cifrada o no. → Tarea 2.
4. Cerrar el editor de talonarios sin guardar deja la tabla como estaba. → Tarea 3.
5. Un gerente que abre Configuración ve la nota de solo lectura y no puede cambiar campos que el servidor le rechazaría. → Tarea 1.

---

### Task 1: Estructura por grupos y guardado por pestaña

**Files:**
- Modify `src/views/SettingsViewSQL.jsx` (contenedor).
- Create en `src/components/settings/`: `PreferencesTab.jsx`, `RegistersTab.jsx`, `PrinterTab.jsx`, `OrderModeTab.jsx`, `CustomerPricingTab.jsx`, `NcfTab.jsx` y `EmailTab.jsx`. Reutilizar los que existen: PaymentTermsTab, RemindersTab, WithholdingsTab, WarehousesTab y el panel de e-CF.
- Create `src/hooks/useUnsavedGuard.js`.
- Test `test/settingsStructure.spec.jsx`.

**Produces:**
- Barra lateral agrupada (con `aria-current`) y un selector en móvil.
- Cada pestaña recibe `{ profile, canEdit, onSaved, setDirty }` y guarda solo sus campos con `settingsApi.update(<parcial>)`.
- `useUnsavedGuard(tabName)` pregunta con `confirmDialog` al cambiar de pestaña si hay cambios.
- Mover el código sin cambiar su comportamiento, salvo el guardado parcial, la nota de solo lectura y las etiquetas.

- [ ] **Step 1: Pruebas:**
  - los grupos y pestañas aparecen en el orden de Global Constraints;
  - con cambios sin guardar, cambiar de pestaña pide confirmación;
  - guardar Preferencias manda solo sus campos (sin `smtp`, `cash` ni `customerCategories`);
  - un gerente ve la nota de solo lectura.
- [ ] **Step 2:** Correr → falla.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Correr → PASS, con las pruebas existentes de Configuración y de sus pestañas (búscalas con grep en `test/`). Correr el build.
- [ ] **Step 5:** Commit `Configuración: grupos, una pieza por pestaña y guardado por pestaña`.

### Task 2: Correo

**Files:**
- Modify `src/components/settings/EmailTab.jsx`, `src/views/InvoicesViewSQL.jsx`, `src/components/modals/InvoiceDetailModal.jsx` (o donde esté), `src/components/receivables/ReceivableDetailModal.jsx` y `src/views/AccountsReceivableViewSQL.jsx`.
- Modify `backend/src/services/emailService.js`, `backend/src/services/security.js`, `backend/src/routes/settings.js`, `backend/src/routes/email.js` y `backend/src/services/mailGuard.js`.
- Create `backend/src/services/secretBox.js`.
- Test `test/secretBox.spec.js`, `test/emailTab.spec.jsx` y `test/smtpConfigured.spec.js`.

**Consumes** Tarea 1 (EmailTab). **Produces:** las metas 1 a 6 de la spec. Además:
- una función pura `smtpConfigured(companyProfile) => boolean` (en `src/utils/`), usada en las 5 pantallas;
- en `secretBox.js`, `seal(text)` y `open(text)`; `open` devuelve el texto si no tiene prefijo;
- `mergeSmtp` acepta `clearPassword: true` para borrar la contraseña.

- [ ] **Step 1: Pruebas:**
  - `seal`/`open`: ida y vuelta; texto sin prefijo; clave equivocada → error claro; sin clave → texto en claro;
  - `smtpConfigured`: verdadero con `{ smtp: { host, user, hasPassword: true } }` y falso sin `hasPassword`;
  - EmailTab: `ventas@x.com` es válido; el campo de prueba viene con el correo del usuario; elegir 465 marca SSL; probar muestra el error del servidor;
  - `publicSettings` nunca devuelve `pass`, ni cifrado.
- [ ] **Step 2:** Correr → falla.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Correr → PASS. Hacer `node --check` de las rutas y servicios tocados. Correr el build.
- [ ] **Step 5:** Commit `Configuración: correo que sí envía, prueba clara y contraseña cifrada`.

### Task 3: Talonarios, cajas, categorías, modo de pedidos, impresora y detalles

**Files:**
- Modify `src/components/settings/NcfTab.jsx`, `src/components/modals/NcfModal.jsx`, `RegistersTab.jsx`, `CustomerPricingTab.jsx`, `OrderModeTab.jsx` y `PrinterTab.jsx`.
- Modify `src/App.jsx` (aviso doble), los interruptores (búscalos con grep `role="switch"` en `src/components/settings/`), `backend/src/routes/settings.js` (modo de pedidos) y el código de impresión que lee `printerName` (búscalo con grep).
- Test `test/ncfModal.spec.jsx`, `test/registersTab.spec.jsx`, `test/customerPricingTab.spec.jsx` y `test/orderModeSettings.spec.js`.

**Consumes** Tarea 1. **Produces:** las metas 7 a 14 de la spec.

- [ ] **Step 1: Pruebas:**
  - NcfModal: editar y cerrar sin guardar no cambia el arreglo original;
  - alertas NCF: 9 restantes avisa, 10 no, vencido avisa, `end = 0` no avisa;
  - Cajas: escribir el código no pierde el foco (la fila no se remonta), "Añadir" después de borrar no repite el código, y el código de una caja guardada queda deshabilitado;
  - Categorías: renombrar conserva el descuento, aunque el nombre pase por vacío, y un nombre repetido da error;
  - servidor: PUT /settings ignora `availableOrderModes` y `businessType`, y rechaza un `orderMode` no permitido (lógica pura extraída);
  - impresora: el valor del equipo gana sobre el de la empresa.
- [ ] **Step 2:** Correr → falla.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Correr → PASS. Hacer `node --check` de settings.js. Correr el build.
- [ ] **Step 5:** Commit `Configuración: talonarios, cajas, categorías, modo de pedidos e impresora por equipo`.
