# Tarjetas de regalo de ZendaERP

El módulo de tarjetas de regalo va antes del programa de lealtad. Administración emite con saldo asignado. En caja se permite combinar el canje con efectivo, tarjeta bancaria, cheque o transferencia.

## Flujo

- La tarjeta guarda valor inicial, saldo, moneda, emisión, vencimiento y movimientos. El código se genera al azar y se muestra para entregar la tarjeta. La base conserva su huella y los últimos cuatro caracteres.
- El canje pertenece a una empresa y una factura. La misma transacción registra el medio de pago y disminuye el saldo. Una clave de operación permite repetir la solicitud después de una desconexión sin aplicar el cobro otra vez.
- Si se anula un cobro, su reversión restaura el saldo de la tarjeta y queda en el historial. El cobro con tarjeta se distingue de los fondos recibidos en caja.
- El saldo y la fecha de vencimiento se comprueban en el servidor antes de cada canje. El documento entregado muestra la fecha límite.

## Integración fiscal y contable

- Esta fase registra la asignación administrativa mediante un documento interno. En el canje, la parte cubierta por el bono se registra en Promociones con tarjetas de regalo, separada del efectivo.
- En el canje se emite comprobante de consumo por los bienes o servicios. El e-CF usa E32 y registra el bono como forma de pago 5. Si la factura utiliza varios medios se declara el importe de cada uno.
- La vigencia de referencia es de doce meses. Antes de publicar, verificar tanto los comprobantes de emisión y canje como los movimientos de reversión y saldos remanentes.

[Norma General 03-08](https://dgii.gov.do/legislacion/normasGenerales/Documents/NG%20sobre%20%28ITBIS%29%20Tratamiento%20a%20los%20Bonos%20o%20Certificados%20de%20Regalo/norma03-08.pdf) · [Preguntas frecuentes de e-CF, apartado 7](https://www.dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Preguntas%20frecuentes/Generales/Preguntas%20Frecuentes%20e-CF%20Generales.pdf#page=38) · [Formato de e-CF, tabla de formas de pago](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Documentacin%20sobre%20eCF/Formatos%20XML/Formato%20Comprobante%20Fiscal%20Electr%C3%B3nico%20%28e-CF%29%20V1.0.pdf#page=9)

## Comprobaciones

- Una venta rechazada o cancelada no genera saldo disponible. Una tarjeta vigente conserva su saldo remanente según el tipo de canje aprobado.
- Dos cajas canjeando la misma tarjeta, o una caja que reintenta, conservan saldos consistentes y generan un solo movimiento por operación.
- La emisión y el canje aparecen por separado en los comprobantes, el cierre de caja y la contabilidad. Probar con operaciones ficticias antes de habilitar cobros reales.
