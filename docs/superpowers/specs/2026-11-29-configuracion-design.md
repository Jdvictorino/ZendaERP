# Configuración — reestructura y correcciones (diseño)

Rama `configuracion`, sobre `inventario-sucursales` (PR #68). El PR va contra esa rama y pasa a `main` cuando se fusione el #68.

## Intención
La pantalla de Configuración creció a 11 pestañas sueltas, con dos formas de guardar y un archivo de unas 1,200 líneas. Además, una revisión encontró errores que hoy afectan a los clientes; el más grave es que el correo configurado nunca se usa para enviar documentos.

## Decisión del dueño (2026-11-29)
"Sigue con la estructura que propones, y revisa posibles errores, por ejemplo en la parte de las integraciones de correo." Estructura aprobada:
```
General          Preferencias (divisa, productos personalizables, sonidos)
Ventas y caja    Cajas y terminales · Impresora de tickets · Modo de pedidos
Clientes y cobro Categorías y precios · Condiciones de pago · Recordatorios
Fiscal           Talonarios NCF · e-CF · Retenciones
Inventario       Sucursales y almacenes
Integraciones    Correo (SMTP)
```
Cada pestaña tiene su botón "Guardar" y avisa si se sale con cambios sin guardar. Hay una pieza (archivo) por pestaña.

## Metas
### Estructura
- La barra lateral se agrupa con los títulos de grupo de arriba (`aria-current` en la pestaña activa). En móvil, un selector en lugar de la barra.
- `SettingsViewSQL.jsx` queda como contenedor: carga el perfil, decide qué pestañas se ven y pasa a cada pestaña lo que necesita. Cada pestaña es un archivo en `src/components/settings/`.
- **Guardar por pestaña:**
  - cada pestaña manda solo sus campos, no el formulario entero;
  - al cambiar de pestaña o salir con cambios sin guardar, se pregunta "Tienes cambios sin guardar en <pestaña>. ¿Salir sin guardar?";
  - guardar una pestaña no borra lo que otra tiene sin guardar.
- Las etiquetas se escriben con mayúscula solo al inicio ("Divisa principal", "Permiso de supervisor").
- **Permisos:** no cambian.
  - Una pestaña que el rol puede ver pero no editar muestra los campos deshabilitados y la nota "Solo un administrador puede cambiar estas opciones".
  - Los usuarios de sucursal ya no ven Configuración (PR #68).

### Correo (Integraciones)
1. **Enviar con el correo de la empresa.** Las pantallas que mandan documentos (Facturas, detalle de factura, cuentas por cobrar) leen `companyProfile.smtp` (`host`, `user`, `hasPassword`) en lugar de `companyProfile.settings.smtp`, que no existe. Con SMTP configurado usan el envío del servidor (SendEmailModal); sin él, mailto, como hoy.
2. **Correo de prueba:**
   - se valida con `/^[^\s@]+@[^\s@]+\.[^\s@]+$/`;
   - el campo viene lleno con el correo del usuario que inició sesión;
   - "Probar envío" guarda solo `{ smtp }` (si hay cambios) y después prueba;
   - el error del servidor se muestra tal cual (credenciales, conexión, TLS, "solo a clientes, proveedores o usuarios");
   - se agrega la ayuda "La prueba se envía a un cliente, proveedor o usuario de la empresa; usa tu propio correo".
3. **Puerto y SSL:** al escribir 465 se marca SSL; al escribir 587 o 25 se desmarca. Si el usuario los combina distinto, se avisa "El puerto 465 usa SSL; el 587 usa STARTTLS". El puerto se guarda como número.
4. **Tiempo de espera:** el envío con SMTP de la empresa usa `connectionTimeout` y `greetingTimeout` de 10 s y `socketTimeout` de 20 s.
5. **Contraseña cifrada:**
   - si el servidor tiene la variable `SETTINGS_KEY`, la contraseña se guarda cifrada (AES-256-GCM, con prefijo `enc:v1:`) y se descifra solo al enviar;
   - sin la clave, se guarda como hoy y el log del servidor avisa una vez;
   - una contraseña ya guardada en claro se cifra la próxima vez que se guarde el correo;
   - "Borrar contraseña" deja la contraseña vacía (hoy un campo vacío la conserva).
6. **Quién envía:** `POST /email/send` exige uno de los roles que manejan documentos (`rolesFor('invoices', 'finance-accounts-receivable')`). El límite de 50 por hora no cuenta los envíos fallidos.

### Otras correcciones
7. **Talonarios NCF:**
   - el editor (NcfModal) trabaja sobre una copia, así que cerrar sin guardar no deja cambios;
   - guardar NCF publica solo `{ ncfSequences, ncf }`, no los cambios sin guardar de otras pestañas;
   - las alertas: "menos de 10" usa `< 10`, un talonario vencido también avisa, y uno con `end = 0` (sin límite) no avisa.
8. **Cajas:**
   - cada fila tiene una clave estable (un id interno), así que escribir el código no pierde el foco;
   - "Añadir" crea un código que no se repite;
   - el código de una caja ya guardada no se puede cambiar, porque los turnos lo usan; se puede cambiar el nombre.
9. **Categorías de clientes:**
   - al renombrar una categoría, su descuento la sigue aunque el nombre quede vacío un momento;
   - no se permiten dos categorías con el mismo nombre.
10. **Errores del servidor:** guardar muestra el mensaje real del servidor, por ejemplo "Cada categoría necesita un nombre" o "Una caja tiene una sucursal no válida".
11. **Modo de pedidos:**
    - el servidor ignora `availableOrderModes` y `businessType` en PUT /settings (los controla la licencia) y rechaza un `orderMode` fuera de los permitidos;
    - en la app, los botones de modo no se pueden pulsar sin permiso y tienen `aria-pressed`;
    - se quitan los `**` literales del texto.
12. **Impresora de tickets por equipo:** el nombre de la impresora se guarda en el equipo (localStorage, con try/catch); el valor de la empresa queda como predeterminado. Así cada caja usa su impresora.
13. **Avisos dobles:** un solo aviso por guardado (hoy sale "Perfil actualizado." además del de la pestaña).
14. **Accesibilidad:**
    - etiquetas en los campos de categorías y descuentos;
    - foco visible en los interruptores;
    - el interruptor apagado tiene color en modo oscuro.

## No metas
- Cambiar quién puede editar Configuración.
- Plantillas de correo, firma o varios remitentes (proyecto 4).
- Probar o rediseñar el panel de e-CF (EcfConfigPanel), salvo moverlo de lugar.
- Contadores de secuencias B03–B17.

## Anti-metas
- Que guardar una pestaña cambie o borre datos de otra.
- Que la contraseña del correo salga en una respuesta del servidor.
- Que un cliente con correo configurado siga recibiendo mailto.

## Qué queda a quien construye
- Los nombres de los componentes de cada pestaña y cómo comparten el estado de "cambios sin guardar".
- El helper de cifrado (con prueba de ida y vuelta, y de clave equivocada).
