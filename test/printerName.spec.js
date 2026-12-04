import { describe, it, expect, beforeEach } from 'vitest';
import { pickPrinterName, resolvePrinterName, DEVICE_PRINTER_KEY } from '../src/utils/printer.js';

describe('impresora por equipo', () => {
  beforeEach(() => { try { localStorage.clear(); } catch { /* sin storage */ } });
  it('el valor del equipo gana sobre el de la empresa', () => {
    expect(pickPrinterName('Caja 2', 'Cocina')).toBe('Caja 2');
    expect(pickPrinterName('', 'Cocina')).toBe('Cocina');
    expect(pickPrinterName(null, '')).toBe('');
  });
  it('lee el equipo de localStorage', () => {
    localStorage.setItem(DEVICE_PRINTER_KEY, 'EPSON-1');
    expect(resolvePrinterName('Cocina')).toBe('EPSON-1');
    localStorage.removeItem(DEVICE_PRINTER_KEY);
    expect(resolvePrinterName('Cocina')).toBe('Cocina');
  });
});
