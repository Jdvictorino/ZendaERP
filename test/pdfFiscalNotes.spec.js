import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getDocument } = vi.hoisted(() => ({ getDocument: vi.fn() }));
vi.mock('../src/api/client.js', () => ({ default: { ecf: { getDocument } } }));
vi.mock('../src/utils/loadScript.js', () => ({ loadScript: vi.fn() }));

import { generatePDF } from '../src/utils/pdfGenerator.js';

const xmlSigned = '<ECF><Encabezado><Emisor><FechaEmision>08-12-2026</FechaEmision></Emisor><Totales>' +
    '<MontoGravadoTotal>100</MontoGravadoTotal><ITBIS1>18</ITBIS1><TotalITBIS>18</TotalITBIS><MontoTotal>118</MontoTotal>' +
    '</Totales></Encabezado><DetallesItems><Item><IndicadorFacturacion>1</IndicadorFacturacion>' +
    '<NombreItem>Taza &amp; caja</NombreItem><CantidadItem>1</CantidadItem><UnidadMedida>6</UnidadMedida>' +
    '<PrecioUnitarioItem>125</PrecioUnitarioItem><DescuentoMonto>25</DescuentoMonto><MontoItem>100</MontoItem>' +
    '</Item></DetallesItems></ECF>';

describe('representación impresa de una nota electrónica', () => {
    const text = vi.fn();
    const autoTable = vi.fn();

    beforeEach(() => {
        text.mockClear();
        autoTable.mockClear();
        window.jspdf = {
            jsPDF: class {
                internal = { pageSize: { height: 297 }, getNumberOfPages: () => 1 };
                lastAutoTable = { finalY: 100 };
                text = text;
                autoTable = autoTable;
                splitTextToSize = (value) => [value].flat();
                setFont() {}
                setFontSize() {}
                setTextColor() {}
                setFillColor() {}
                setDrawColor() {}
                setLineWidth() {}
                setPage() {}
                line() {}
                rect() {}
                link() {}
                output() {}
            },
        };
    });

    it.each([['credit-note', 'E34'], ['debit-note', 'E33']])('imprime la fecha, el detalle y los montos firmados de %s', async (type, prefix) => {
        const eNcf = prefix + '0000000001';
        getDocument.mockResolvedValue({ eNcf, xmlSigned, ncfModificado: 'E310000000001', codigoModificacion: '3', securityCode: 'ABCDEF' });
        await generatePDF({
            ncfNumber: eNcf, date: '2026-12-09', amount: 999, reason: 'Ajuste acordado',
            ecfDocuments: [{ id: 'ecf-note' }],
        }, type, { currency: 'DOP' }, { name: 'Cliente de prueba' }, null, 'arraybuffer');

        const { body, head } = autoTable.mock.calls[0][0];
        expect(head[0]).toEqual(['Cant.', 'Descripción', 'Unidad de medida', 'Precio', 'Desc.', 'ITBIS', 'Valor']);
        expect(body[0]).toEqual(['1', 'Taza & caja', 'Caja', 'RD$125.00', '-RD$25.00', 'RD$18.00', 'RD$100.00']);
        const printedText = text.mock.calls.flatMap(([value]) => [value].flat()).join('\n');
        expect(printedText).toContain('08/12/2026');
        expect(printedText).toContain('E310000000001');
        expect(printedText).toContain('ABCDEF');
        expect(printedText).toContain('RD$118.00');
        expect(printedText).not.toContain('999.00');
    });
});
