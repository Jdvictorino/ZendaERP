// @vitest-environment node
import { vi, describe, it, expect, beforeEach } from 'vitest';
vi.mock('../src/api/client.js', () => ({ default: {} }));
import { branchLine, printBranchLine, setPrintBranches } from '../src/utils/branchLine.js';
import { generateThermalReceiptHTML } from '../src/utils/escposGenerator.js';
const { drawDocumentHeader } = await import('../src/utils/pdfGenerator.js');

const norte = { id: 'b2', name: 'Norte', address: 'Calle 1', phone: '809-555-0000' };
const doc = { orderNumber: 'F-1', items: [], branch: norte };

describe('branchLine', () => {
    it('une las partes con raya y omite las vacías', () => {
        expect(branchLine(norte, 2)).toBe('Sucursal: Norte — Calle 1 — 809-555-0000');
        expect(branchLine({ name: 'Norte', address: '', phone: '809' }, 2)).toBe('Sucursal: Norte — 809');
        expect(branchLine({ name: 'Norte', address: { street: 'Calle 1', city: 'Santiago' } }, 3)).toBe('Sucursal: Norte — Calle 1, Santiago');
    });
    it('no sale con una sola sucursal activa o sin sucursal', () => {
        expect(branchLine(norte, 1)).toBeNull();
        expect(branchLine(null, 2)).toBeNull();
    });
});

describe('impresión', () => {
    beforeEach(() => setPrintBranches([{ id: 'b1', name: 'Principal' }, norte]));
    it('ticket ESC/POS: sale con 2 sucursales y no con 1', () => {
        expect(generateThermalReceiptHTML(doc, 'invoice', { name: 'Tienda' }, {}, {})).toContain('Sucursal: Norte — Calle 1 — 809-555-0000');
        setPrintBranches([norte]);
        expect(generateThermalReceiptHTML(doc, 'invoice', { name: 'Tienda' }, {}, {})).not.toContain('Sucursal:');
    });
    it('busca la sucursal por branchId si la factura no la trae', () => {
        expect(printBranchLine({ branchId: 'b2' })).toContain('Norte');
    });
    it('un usuario de sucursal usa el conteo del servidor, no las sucursales que recibe', () => {
        setPrintBranches([norte], 3);
        expect(printBranchLine(doc)).toContain('Norte');
        setPrintBranches([norte], 1);
        expect(printBranchLine(doc)).toBeNull();
    });
    it('encabezado del PDF: lleva la línea o no', () => {
        const run = (d) => {
            const texts = [];
            const pdf = { setTextColor() {}, setFont() {}, setFontSize() {}, setDrawColor() {}, setLineWidth() {}, line() {}, addImage() {},
                splitTextToSize: (t) => [].concat(t), text: (t) => texts.push([].concat(t).join('|')) };
            drawDocumentHeader(pdf, {}, { companyProfile: { name: 'Tienda' }, docTitle: 'FACTURA', docData: d });
            return texts.join('\n');
        };
        expect(run(doc)).toContain('Sucursal: Norte — Calle 1 — 809-555-0000');
        setPrintBranches([norte]);
        expect(run(doc)).not.toContain('Sucursal:');
    });
});
