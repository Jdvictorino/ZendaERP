import { formatCurrency } from './formatCurrency.js';
import toast from 'react-hot-toast';
import { loadScript } from './loadScript.js';
import { withEcfPrintData, qrModules } from './ecfPrint.js';
import { docLine, docTotals, qtyText, customerTaxId, invoiceTitle, showNotesColumn, isEcfDoc, lineDiscount, modificationInfo, baseSplit, termLines, LATE_NOTE_LEGEND } from './docLines.js';
import { round2 } from './tax.js';
import { printBranchLine } from './branchLine.js';
import { lineCalc, noteLines, noteReturnLines } from './noteSplit.js';
import { BASE_UNITS, PACKAGE_TYPES } from './units.js';

let pdfLibrariesPromise = null;

const ensurePdfLibraries = async () => {
    if (!pdfLibrariesPromise) {
        pdfLibrariesPromise = (async () => {
            await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js');
            await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js');
        })();
    }
    return pdfLibrariesPromise;
};

const formatDate = (dateObject) => {
    if (!dateObject) return 'N/A';
    if (typeof dateObject === 'string' && /^\d{2}-\d{2}-\d{4}$/.test(dateObject)) return dateObject.replaceAll('-', '/');
    // Firebase Timestamp
    if (dateObject.seconds) {
        return new Date(dateObject.seconds * 1000).toLocaleDateString('es-DO');
    }
    // Date object
    if (dateObject instanceof Date) {
        return dateObject.toLocaleDateString('es-DO');
    }
    // Fecha sin hora (guardada como medianoche UTC): en RD (UTC-4) saldría con el día anterior
    if (typeof dateObject === 'string' && /^\d{4}-\d{2}-\d{2}(T00:00:00(\.0+)?Z)?$/.test(dateObject)) {
        return dateObject.slice(0, 10).split('-').reverse().join('/');
    }
    // ISO string (PostgreSQL/Prisma)
    if (typeof dateObject === 'string') {
        const parsed = new Date(dateObject);
        if (!isNaN(parsed.getTime())) {
            return parsed.toLocaleDateString('es-DO');
        }
    }
    return 'Fecha inválida';
};

const DEFAULT_THEME = {
    primary: [34, 65, 54],
    accent: [76, 118, 97],
    textPrimary: [26, 32, 29],
    textSecondary: [63, 75, 69],
    subtleBg: [229, 237, 232],
    cardBg: [244, 248, 245],
    tableAltRow: [248, 250, 248],
    border: [207, 217, 211],
};

const hexToRgb = (value) => {
    if (!value || typeof value !== 'string') return null;
    const normalized = value.replace('#', '');
    if (!/^[0-9a-f]{6}$/i.test(normalized)) return null;
    const bigint = parseInt(normalized, 16);
    return [
        (bigint >> 16) & 255,
        (bigint >> 8) & 255,
        bigint & 255,
    ];
};

const clampColor = (channel) => Math.min(255, Math.max(0, Math.round(channel)));

const lightenColor = (rgb, amount = 0.2) => {
    if (!rgb) return null;
    return rgb.map((channel) => clampColor(channel + (255 - channel) * amount));
};

const resolveTheme = (companyProfile = {}) => {
    const brandColor = hexToRgb(companyProfile.brandColor) || hexToRgb(companyProfile.primaryColor);
    const accentColor = hexToRgb(companyProfile.accentColor);

    if (!brandColor && !accentColor) {
        return DEFAULT_THEME;
    }

    const primary = brandColor || DEFAULT_THEME.primary;
    const accent = accentColor || lightenColor(primary, 0.3) || DEFAULT_THEME.accent;

    return {
        primary,
        accent,
        textPrimary: DEFAULT_THEME.textPrimary,
        textSecondary: DEFAULT_THEME.textSecondary,
        subtleBg: DEFAULT_THEME.subtleBg,
        cardBg: DEFAULT_THEME.cardBg,
        tableAltRow: DEFAULT_THEME.tableAltRow,
        border: DEFAULT_THEME.border,
    };
};

const setBodyTextColor = (doc, theme) => {
    doc.setTextColor(...(theme.textPrimary || DEFAULT_THEME.textPrimary));
};

export const drawDocumentHeader = (doc, theme, { companyProfile = {}, docTitle, numberLabel, docNumber, documentDate, validUntil, modification, docData }) => {
    const branchText = printBranchLine(docData);
    const ink = theme.textPrimary || DEFAULT_THEME.textPrimary;
    const muted = theme.textSecondary || DEFAULT_THEME.textSecondary;
    let issuerX = 14;
    if (companyProfile.logo) {
        try {
            const { width, height } = doc.getImageProperties(companyProfile.logo);
            const scale = Math.min(22 / width, 22 / height);
            doc.addImage(companyProfile.logo, 14, 15, width * scale, height * scale);
            issuerX = 40;
        } catch (error) {
            console.error('Error adding logo to PDF header:', error);
        }
    }

    doc.setDrawColor(...(theme.primary || DEFAULT_THEME.primary));
    doc.setLineWidth(1);
    doc.line(14, 10, 196, 10);

    doc.setTextColor(...ink);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    const issuer = doc.splitTextToSize(companyProfile.name || 'Nombre de la Empresa', 104 - issuerX);
    doc.text(issuer, issuerX, 20, { lineHeightFactor: 1.15 });
    doc.setFontSize(16);
    const title = doc.splitTextToSize(docTitle || 'Documento', 84);
    doc.text(title, 196, 20, { align: 'right', lineHeightFactor: 1.15 });

    const { street, sector, city, province, zipCode, country } = companyProfile.address || {};
    const address = typeof companyProfile.address === 'string' ? companyProfile.address : [street, sector, city, province, zipCode, country].filter(Boolean).join(', ');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(...muted);
    const contact = doc.splitTextToSize([
        companyProfile.rnc && `RNC: ${companyProfile.rnc}`,
        address,
        [companyProfile.phone, companyProfile.email].filter(Boolean).join(' | '),
        branchText,
    ].filter(Boolean), 104 - issuerX);
    const contactY = 20 + issuer.length * 5.7;
    if (contact.length) doc.text(contact, issuerX, contactY, { lineHeightFactor: 1.25 });

    const numberY = 20 + title.length * 6.5;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(...ink);
    if (numberLabel) doc.text(`${numberLabel} ${docNumber || 'N/A'}`, 196, numberY, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(...muted);
    const metadata = doc.splitTextToSize([
        `Fecha de emisión: ${formatDate(documentDate)}`,
        validUntil && `Vencimiento de secuencia: ${formatDate(validUntil)}`,
        modification?.ncf && `${String(modification.ncf).startsWith('E') ? 'e-NCF' : 'NCF'} modificado: ${modification.ncf}`,
        modification?.label,
    ].filter(Boolean), 84);
    doc.text(metadata, 196, numberY + 5, { align: 'right', lineHeightFactor: 1.25 });

    const bottom = Math.max(40, contactY + contact.length * 4, numberY + 5 + metadata.length * 4);
    doc.setDrawColor(...(theme.border || DEFAULT_THEME.border));
    doc.setLineWidth(0.25);
    doc.line(14, bottom, 196, bottom);
    setBodyTextColor(doc, theme);
    return bottom + 5;
};

// Datos del cliente como pide la DGII: RNC/Cédula y nombre o razón social; el resto solo si existe
const buildCustomerLines = (doc, customerDetails, docData, width) => {
    const taxId = customerTaxId(customerDetails, docData);
    const phone = customerDetails?.phone || docData?.customerPhone;
    const email = customerDetails?.email || docData?.customerEmail;
    const rawAddress = customerDetails?.address || docData?.customerAddress;
    const address = rawAddress && typeof rawAddress === 'object' ? Object.values(rawAddress).filter(Boolean).join(', ') : rawAddress;
    const lines = [
        taxId ? `RNC/Cédula: ${taxId}` : '',
        `Nombre o razón social: ${customerDetails?.name || docData?.customerName || 'Consumidor final'}`,
        phone ? `Tel.: ${phone}` : '',
        email ? `Correo: ${email}` : '',
        address ? `Dirección: ${address}` : '',
    ].filter(Boolean);

    return doc.splitTextToSize(lines, width);
};

const buildEmitterLines = (doc, emitterInfo) => {
    if (!emitterInfo) {
        return [''];
    }

    // Compatibilidad Firebase y PostgreSQL
    const fullName = emitterInfo.fullName || 
        (emitterInfo.firstName && emitterInfo.lastName ? `${emitterInfo.firstName} ${emitterInfo.lastName}` : '') ||
        emitterInfo.name || '';
    // emitterInfo.id es el id interno del usuario: no se imprime
    const lines = [
        fullName,
        emitterInfo.employeeId ? `Empleado N.º ${emitterInfo.employeeId}` : '',
    ].filter(Boolean);

    return doc.splitTextToSize(lines.length ? lines : [''], 48);
};

// Cliente a la izquierda (parte inferior del encabezado, art. 7 Norma 06-2018); "Atendido por" pequeño a la derecha
const drawInfoCards = (doc, theme, { customerDetails, docData, emitterInfo, startY, leftTitle = 'Cliente' }) => {
    const cardPadding = 6;
    const cardWidth = 128;
    const emitterX = 148;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    const customerLines = buildCustomerLines(doc, customerDetails, docData, cardWidth - cardPadding * 2);
    doc.setFontSize(8);
    const emitterLines = emitterInfo ? buildEmitterLines(doc, emitterInfo) : [];

    const cardHeight = Math.max(customerLines.length, emitterLines.length) * 4.5 + 15;

    doc.setFillColor(...(theme.cardBg || DEFAULT_THEME.cardBg));
    doc.rect(14, startY, 182, cardHeight, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text(leftTitle, 14 + cardPadding, startY + cardPadding + 2);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text(customerLines, 14 + cardPadding, startY + cardPadding + 9, { lineHeightFactor: 1.4 });

    if (emitterLines.length && emitterLines[0]) {
        doc.setTextColor(...(theme.textSecondary || DEFAULT_THEME.textSecondary));
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8);
        doc.text('Atendido por', emitterX, startY + cardPadding + 2);
        doc.setFont('helvetica', 'normal');
        doc.text(emitterLines, emitterX, startY + cardPadding + 7, { lineHeightFactor: 1.4 });
        setBodyTextColor(doc, theme);
    }

    return startY + cardHeight + 8;
};


const resolveSku = (item) => {
    const isValid = (value) => typeof value === 'string' && value.trim().length > 0;
    const candidates = [
        item?.sku,
        item?.productSku,
        item?.variantSku,
        item?.variantInfo?.sku,
        item?.code,
        item?.productCode,
        item?.ean,
        item?.product?.sku,
        item?.product?.code,
        item?.source?.variant?.sku,
        item?.source?.variant?.code,
        item?.source?.product?.sku,
        item?.source?.product?.code,
    ];
    const match = candidates.find(isValid);
    return match ? String(match).trim() : '-';
};

const drawItemsTable = (doc, theme, { items = [], currency, startY, pricesIncludeTax, withNotes, fiscal, topMargin, bottomReserve, onNewPage, rowPages }) => {
    if (!items.length) {
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(9);
        doc.text('No se registraron productos o servicios en este documento.', 14, startY + 4);
        return startY + 12;
    }

    const discounts = items.map((item) => item.printDiscount ?? lineDiscount(item, pricesIncludeTax));
    const withSurcharge = items.some((item) => item.printSurcharge > 0);
    const withDiscount = discounts.some((discount) => discount > 0);
    const notesColumn = withNotes && !fiscal;
    const body = items.map((item, i) => {
        const name = item.name || item.productName || item.product?.name || '-';
        const sku = resolveSku(item);
        const notes = withNotes && (item.customizationNotes || item.description || item.notes);
        const { unit: price, amount } = docLine(item, pricesIncludeTax);
        const rate = Number(item.taxRate) || 0;
        const description = [
            rate === 0 ? `E  ${name}` : name,
            sku !== '-' && `Cód. ${sku}`,
            fiscal && notes && `Notas: ${notes}`,
        ].filter(Boolean).join('\n');
        const row = [qtyText(fiscal ? { quantity: item.quantity } : item), description];
        if (fiscal) {
            const unitCode = item.packaging?.unitCode ?? item.unitCode;
            const unit = [...BASE_UNITS, ...PACKAGE_TYPES].find((entry) => entry.dgii === Number(unitCode));
            row.push(unit?.label || BASE_UNITS.find((entry) => entry.code === item.product?.unit)?.label || 'Unidad');
        }
        if (notesColumn) row.push(notes || '-');
        row.push(formatCurrency(price, currency));
        if (withDiscount) row.push(discounts[i] > 0 ? formatCurrency(-discounts[i], currency) : '-');
        if (withSurcharge) row.push(item.printSurcharge > 0 ? formatCurrency(item.printSurcharge, currency) : '-');
        row.push(formatCurrency(item.printItbis ?? round2(amount * rate / 100), currency), formatCurrency(amount, currency));
        return row;
    });

    const head = ['Cant.', 'Descripción', ...(fiscal ? ['Unidad de medida'] : []), ...(notesColumn ? ['Notas'] : []),
        'Precio', ...(withDiscount ? ['Desc.'] : []), ...(withSurcharge ? ['Recargo'] : []), 'ITBIS', 'Valor'];
    const qtyWidth = fiscal ? 15 : 22;
    const extraWidth = fiscal ? 23 : notesColumn ? 27 : 0;
    const moneyCols = 3 + Number(withDiscount) + Number(withSurcharge);
    const moneyWidth = moneyCols === 5 ? 23 : moneyCols === 4 ? 26 : 29;
    const firstMoney = head.length - moneyCols;
    const columnStyles = {
        0: { halign: 'right', cellWidth: qtyWidth },
        1: { cellWidth: 182 - qtyWidth - extraWidth - moneyWidth * moneyCols },
        ...(extraWidth ? { 2: { cellWidth: extraWidth } } : {}),
    };
    for (let c = firstMoney; c < head.length; c += 1) {
        columnStyles[c] = { halign: 'right', cellWidth: moneyWidth };
    }

    doc.autoTable({
        ...documentTableStyles(theme),
        head: [head],
        body,
        startY,
        margin: { left: 14, right: 14, top: topMargin, bottom: bottomReserve },
        rowPageBreak: 'avoid',
        willDrawPage: (data) => { if (data.pageNumber > 1) onNewPage(); },
        columnStyles,
        didParseCell: (data) => {
            if (data.section === 'head') {
                data.cell.styles.halign = data.column.index === 0 || data.column.index >= firstMoney ? 'right' : 'left';
            }
        },
        didDrawCell: (data) => {
            if (data.section === 'body' && data.column.index === 0 && data.row.index >= 0) {
                rowPages[data.row.index] = doc.internal.getCurrentPageInfo().pageNumber;
            }
        },
    });
    return doc.lastAutoTable.finalY + 6;
};

const documentTableStyles = (theme) => ({
    theme: 'plain',
    tableWidth: 182,
    styles: {
        fontSize: 9,
        cellPadding: { top: 2.7, right: 2.3, bottom: 2.7, left: 2.3 },
        textColor: theme.textPrimary,
        lineColor: theme.border,
        lineWidth: { bottom: 0.18 },
    },
    headStyles: { fillColor: theme.subtleBg, textColor: theme.textPrimary, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: theme.tableAltRow },
});

const drawFinancialSection = (doc, theme, { docData, currency, bankDetails, startY, newPage, contentBottom, lines, noteAmount }) => {
    const cardWidth = 81;
    const summaryX = 115;
    const coupon = docTotals(docData);
    const split = baseSplit(docData);
    const summaryEntries = [
        ['Subtotal gravado', coupon?.subtotal ?? split.gravado],
        ['Subtotal exento', coupon ? 0 : split.exento],
        ...((coupon?.discount ?? docData.discountAmount) > 0 ? [['Descuento', -(coupon?.discount ?? docData.discountAmount)]] : []),
        ['Total ITBIS', docData.itbis ?? docData.taxAmount ?? 0],
    ];
    if (noteAmount !== undefined && !lines) summaryEntries.length = 0;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    const terms = termLines(docData);
    const detail = [
        ...(bankDetails?.bankName ? [
            `Banco: ${bankDetails.bankName}`,
            `Beneficiario: ${bankDetails.beneficiaryName || ''}`,
            `Tipo de cuenta: ${bankDetails.accountType || ''}`,
            `No. de cuenta: ${bankDetails.accountNumber || ''}`,
            `RNC/Cédula: ${bankDetails.beneficiaryId || ''}`,
        ] : []),
        ...terms,
        docData.exemptionNumber && `Exento de ITBIS - Carnet N.º ${docData.exemptionNumber}`,
    ].filter(Boolean);
    const wrapped = doc.splitTextToSize(detail, 94);
    const summaryHeight = 16 + summaryEntries.length * 5.6;
    // Los plazos largos pueden ocupar varias hojas; el total queda después de ellos.
    while (wrapped.length && startY + Math.max(summaryHeight, 14 + wrapped.length * 4.3) > contentBottom) {
        const fit = Math.floor((contentBottom - startY - 14) / 4.3);
        if (fit > 0) drawPaymentDetails(doc, theme, wrapped.splice(0, fit), startY, bankDetails);
        startY = newPage();
    }
    if (startY + summaryHeight > contentBottom) startY = newPage();
    if (wrapped.length) drawPaymentDetails(doc, theme, wrapped, startY, bankDetails);

    setBodyTextColor(doc, theme);
    doc.setDrawColor(...theme.border);
    doc.setLineWidth(0.25);
    doc.line(summaryX, startY, 196, startY);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    summaryEntries.forEach(([label, value], i) => {
        const y = startY + 5.6 * (i + 1);
        doc.text(label, summaryX + 4, y);
        doc.text(formatCurrency(value, currency), 192, y, { align: 'right' });
    });

    const totalY = startY + summaryEntries.length * 5.6 + 4;
    doc.setFillColor(...theme.subtleBg);
    doc.rect(summaryX, totalY, cardWidth, 12, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.text(noteAmount !== undefined && !lines ? 'Monto de la nota' : 'Total', summaryX + 4, totalY + 8);
    doc.text(formatCurrency(docData.total ?? noteAmount ?? 0, currency), 192, totalY + 8, { align: 'right' });
};

const drawPaymentDetails = (doc, theme, lines, startY, bankDetails) => {
    setBodyTextColor(doc, theme);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text(bankDetails?.bankName ? 'Pago por transferencia' : 'Condiciones de pago', 14, startY + 5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text(lines, 14, startY + 11, { lineHeightFactor: 1.35 });
};

const drawExtraNotes = (doc, theme, { startY, newPage, contentBottom, title, notes, shaded = false }) => {
    if (!notes) return startY;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    const lines = doc.splitTextToSize(notes, 170);
    while (lines.length) {
        const fit = Math.floor((contentBottom - startY - 15) / 4.5);
        if (fit < 1) {
            startY = newPage();
            continue;
        }
        const chunk = lines.splice(0, fit);
        const height = 15 + chunk.length * 4.5;
        if (shaded) {
            doc.setFillColor(...lightenColor(theme.accent, 0.88));
            doc.rect(14, startY, 182, height, 'F');
        }
        setBodyTextColor(doc, theme);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10);
        doc.text(title, 20, startY + 6);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9);
        doc.text(chunk, 20, startY + 12, { lineHeightFactor: 1.4 });
        startY = lines.length ? newPage() : startY + height + 4;
    }
    return startY;
};

const QR_X = 20;
const QR_SIZE = 26;
const FISCAL_FOOTER = 57;

const drawEcfFooter = (doc, theme, { top, ecf, modules }) => {
    const x = QR_X + 3;
    if (modules.length) {
        const cell = QR_SIZE / modules.length;
        doc.setFillColor(255, 255, 255);
        doc.rect(QR_X, top, QR_SIZE + 6, QR_SIZE + 6, 'F');
        doc.setFillColor(0, 0, 0);
        modules.forEach((row, y) => row.forEach((on, column) => {
            if (on) doc.rect(x + column * cell, top + 3 + y * cell, cell, cell, 'F');
        }));
        doc.link(QR_X, top, QR_SIZE + 6, QR_SIZE + 6, { url: ecf.qrCodeUrl });
    }
    const labelY = modules.length ? top + QR_SIZE + 10 : top + 8;
    setBodyTextColor(doc, theme);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    if (ecf.securityCode) doc.text(`Código de seguridad: ${ecf.securityCode}`, x, labelY);
    if (ecf.signedAt) doc.text(`Fecha de firma digital: ${ecf.signedAt}`, x, labelY + 4);
};

// Paginación (Informe Técnico e-CF 18.2.3): con más de una página, cada una lleva "Página X de N"; las que no son la
// última llevan sus subtotales (gravado, exento, ITBIS y monto total de la página) y la información de consulta del e-CF.

const drawPageFooters = (doc, theme, { docData, currency, rowPages = [] } = {}) => {
    const pages = doc.internal.getNumberOfPages();
    const height = doc.internal.pageSize.height;
    const items = docData?.items || [];
    const ecf = docData?.ecfData;
    if (pages < 2 && !ecf) return;
    const modules = ecf?.qrCodeUrl ? qrModules(ecf.qrCodeUrl) : [];
    const top = height - (ecf ? FISCAL_FOOTER : 29);
    const itemsByPage = new Map();
    rowPages.forEach((page, i) => {
        if (!itemsByPage.has(page)) itemsByPage.set(page, []);
        itemsByPage.get(page).push(items[i]);
    });

    for (let page = 1; page <= pages; page += 1) {
        doc.setPage(page);
        doc.setDrawColor(...theme.border);
        doc.setLineWidth(0.25);
        doc.line(14, top, 196, top);
        if (ecf) drawEcfFooter(doc, theme, { top: top + 1, ecf, modules });
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(...theme.textSecondary);
        if (pages > 1) doc.text(`Página ${page} de ${pages}`, 196, height - 8, { align: 'right' });

        const onPage = itemsByPage.get(page);
        if (page === pages || !onPage?.length) continue;
        let gravado = 0;
        let exento = 0;
        let itbis = 0;
        onPage.forEach((item) => {
            const { amount } = docLine(item, docData.pricesIncludeTax);
            const rate = Number(item.taxRate) || 0;
            if (rate > 0) {
                gravado += amount;
                itbis += item.printItbis ?? round2(amount * rate / 100);
            } else exento += amount;
        });
        const lines = [
            ['Subtotal gravado página', gravado],
            ['Subtotal exento página', exento],
            ['Subtotal ITBIS página', itbis],
            ['Monto total página', gravado + exento + itbis],
        ];
        lines.forEach(([label, value], i) => {
            doc.setFont('helvetica', i === lines.length - 1 ? 'bold' : 'normal');
            doc.text(label, 115, top + 5 + i * 4.5);
            doc.text(formatCurrency(round2(value), currency), 196, top + 5 + i * 4.5, { align: 'right' });
        });
    }
};

const handleActionOutput = (doc, action, filename) => {
    if (action === 'arraybuffer') return doc.output('arraybuffer');
    if (action === 'blob') return doc.output('blob');
    if (action === 'dataurl') return doc.output('datauristring');

    if (action === 'print') {
        doc.autoPrint();
        window.open(doc.output('bloburl'), '_blank');
        return doc;
    }

    if (action === 'download') {
        doc.save(filename);
        return doc;
    }

    window.open(doc.output('bloburl'), '_blank');
    return doc;
};

// Comprobante que emite la empresa al comprar (B11/B13/B17 o E41/E43/E47), a partir del gasto
const VOUCHER_TITLES = {
    B11: 'Comprobante de Compras', E41: 'Comprobante de Compras Electrónico',
    B13: 'Comprobante de Gastos Menores', E43: 'Comprobante de Gastos Menores Electrónico',
    B17: 'Comprobante para Pagos al Exterior', E47: 'Comprobante para Pagos al Exterior Electrónico',
};
export const voucherDocData = (expense, currency = 'DOP') => {
    const n = (v) => Number(v || 0);
    const itbis = n(expense.itbisFacturado);
    const base = n(expense.montoBienes) + n(expense.montoServicios) || n(expense.montoFacturado);
    const total = base + itbis;
    const withheld = n(expense.itbisRetenido) + n(expense.montoRetencionIsr);
    let assignedItbis = 0;
    const amounts = [['Bienes', expense.montoBienes], ['Servicios', expense.montoServicios]].filter(([, amount]) => n(amount) > 0);
    const items = amounts.map(([name, amount], i) => {
        const printItbis = round2(i === amounts.length - 1 ? itbis - assignedItbis : itbis * n(amount) / base);
        assignedItbis += printItbis;
        return { productName: name, description: expense.description || '', quantity: 1, unitPrice: n(amount), taxRate: itbis > 0 ? 18 : 0, printItbis };
    });
    const notes = [
        n(expense.itbisRetenido) > 0 && `ITBIS retenido: ${formatCurrency(n(expense.itbisRetenido), currency)}`,
        n(expense.montoRetencionIsr) > 0 && `ISR retenido: ${formatCurrency(n(expense.montoRetencionIsr), currency)}`,
        withheld > 0 && `Neto pagado al ${['B11', 'E41'].includes(expense.issuedVoucher) ? 'vendedor' : 'proveedor'}: ${formatCurrency(total - withheld, currency)}`,
        // El B11 en papel lo firma el vendedor al recibir el pago
        expense.issuedVoucher === 'B11' && '\nRecibido conforme (firma del vendedor): ________________________________    Cédula: ____________________',
    ].filter(Boolean).join('\n');
    return {
        ...expense,
        ncfNumber: expense.ncf,
        date: expense.invoiceDate,
        items,
        montoGravado: itbis > 0 ? base : 0,
        montoExento: itbis > 0 ? 0 : base,
        itbis,
        total,
        notes,
        customerName: expense.supplierName,
        customerRnc: expense.rncCedula || expense.foreignPayment?.taxId,
    };
};

// Orden de compra al suplidor: costos por unidad de la línea (sin ITBIS), no precios de venta
export const purchaseOrderDocData = (order) => {
    const supplier = order.supplier || {};
    const expected = order.expectedDate && order.expectedDate.slice(0, 10).split('-').reverse().join('/');
    return {
        ...order,
        items: (order.items || []).map((it) => ({
            productName: (it.product?.name ?? '') + (it.packagingName ? ` — ${it.packagingName}` : ''),
            quantity: it.quantity,
            unitPrice: Number(it.unitCost),
            taxRate: it.taxRate,
            subtotal: round2(Number(it.quantity) * Number(it.unitCost)),
            product: it.packagingName ? {} : { unit: it.product?.unit },
        })),
        subtotal: Number(order.subtotal),
        itbis: Number(order.itbis),
        total: Number(order.total),
        date: order.createdAt,
        notes: [order.notes, expected && `Fecha esperada: ${expected}`].filter(Boolean).join('\n'),
        customerName: supplier.name,
        customerRnc: supplier.identificationNumber || supplier.rnc,
        pricesIncludeTax: false,
    };
};

// Use los montos firmados al reimprimir una nota, aunque haya cambiado la factura de origen.
const readSignedNote = (signedXml) => {
    if (!signedXml) return null;
    const xml = new DOMParser().parseFromString(signedXml, 'application/xml');
    const totals = xml.querySelector('Encabezado > Totales');
    const rows = Array.from(xml.querySelectorAll('DetallesItems > Item'));
    if (!totals || !rows.length) return null;

    const field = (element, tag) => element.querySelector(tag)?.textContent;
    const number = (element, tag) => Number(field(element, tag) || 0);
    const rates = { 1: number(totals, 'ITBIS1'), 2: number(totals, 'ITBIS2'), 3: number(totals, 'ITBIS3') };
    return {
        items: rows.map((item) => ({
            name: field(item, 'NombreItem'),
            quantity: number(item, 'CantidadItem'),
            unitCode: number(item, 'UnidadMedida'),
            unitPrice: number(item, 'PrecioUnitarioItem'),
            subtotal: number(item, 'MontoItem'),
            taxRate: rates[number(item, 'IndicadorFacturacion')] || 0,
            printDiscount: number(item, 'DescuentoMonto'),
            printSurcharge: number(item, 'RecargoMonto'),
        })),
        date: xml.querySelector('Emisor > FechaEmision')?.textContent,
        taxable: number(totals, 'MontoGravadoTotal'),
        exempt: number(totals, 'MontoExento'),
        itbis: number(totals, 'TotalITBIS'),
        total: number(totals, 'MontoTotal'),
    };
};

export const generatePDF = async (docData, docType, companyProfile, customerDetails, emitterInfo, action = 'view') => {
    if (docType === 'purchase-order') docData = purchaseOrderDocData(docData);
    if (docType === 'purchase-voucher') docData = voucherDocData(docData, companyProfile?.currency || 'DOP');
    try {
        await ensurePdfLibraries();
        // Un e-CF impreso lleva su QR, código de seguridad y fecha de firma (representación impresa DGII)
        docData = await withEcfPrintData(docData);
    } catch (error) {
        console.error('Failed to load PDF generation scripts:', error);
        toast.error('No se pudieron cargar las librerías para generar el PDF.');
        return;
    }

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ format: 'a4' });
    const currency = companyProfile?.currency || 'USD';
    const theme = resolveTheme(companyProfile);

    docData ||= {};
    let docTitle = '';
    let docNumber = '';
    let numberLabel = 'NCF:';
    let documentDate = docData?.date;
    let isModificationDocument = false;
    const validUntil = ['invoice', 'purchase-voucher', 'debit-note'].includes(docType) ? (docData?.ncfExpiresAt || docData?.ecfData?.sequenceExpiresAt) : null;
    // NCF guardado por el servidor (ncfNumber); "ncf" es el formato anterior
    const savedNcf = docData?.ncfNumber && docData.ncfNumber !== 'NoFiscal' ? docData.ncfNumber : null;

    switch (docType) {
        case 'invoice':
            docTitle = invoiceTitle(docData);
            docNumber = docData?.ncf?.number || savedNcf || docData?.invoiceNumber;
            if (docData?.ncf?.type === 'Sin Valor Fiscal' || (!docData?.ncf && !savedNcf)) {
                numberLabel = 'Factura N°:';
                docNumber = docData?.invoiceNumber;
            }
            // e-CF: Si tiene eNcf, usar ese como número principal
            if (docData?.ecfData?.eNcf) {
                numberLabel = 'e-NCF:';
                docNumber = docData.ecfData.eNcf;
            }
            documentDate = docData?.billedDate || docData?.date;
            break;
        case 'credit-note':
            docTitle = isEcfDoc(docData) ? invoiceTitle(docData) : 'Nota de Crédito';
            docNumber = savedNcf || docData?.ncf || docData?.creditNoteNumber;
            if (!savedNcf && (!docData?.ncf || docData?.ncf === 'N/A')) {
                numberLabel = 'Nota N°:';
                docNumber = docData?.creditNoteNumber;
            }
            if (docData?.ecfData?.eNcf) {
                numberLabel = 'e-NCF:';
                docNumber = docData.ecfData.eNcf;
            }
            isModificationDocument = true;
            break;
        case 'debit-note':
            docTitle = isEcfDoc(docData) ? invoiceTitle(docData) : 'Nota de Débito';
            docNumber = savedNcf || docData?.ncf || docData?.debitNoteNumber;
            if (!savedNcf && (!docData?.ncf || docData?.ncf === 'N/A')) {
                numberLabel = 'Nota N°:';
                docNumber = docData?.debitNoteNumber;
            }
            if (docData?.ecfData?.eNcf) {
                numberLabel = 'e-NCF:';
                docNumber = docData.ecfData.eNcf;
            }
            isModificationDocument = true;
            break;
        case 'purchase-voucher':
            docTitle = VOUCHER_TITLES[docData?.issuedVoucher] || 'Comprobante';
            docNumber = docData?.ncfNumber;
            documentDate = docData?.invoiceDate;
            break;
        case 'purchase-order':
            docTitle = 'Orden de Compra';
            docNumber = docData?.number;
            numberLabel = 'N.º';
            break;
        case 'quote':
        default:
            docTitle = 'Cotización';
            docNumber = docData?.orderNumber;
            numberLabel = 'Cotización N°:';
            break;
    }

    if (numberLabel === 'NCF:' && String(docNumber || '').startsWith('E')) numberLabel = 'e-NCF:';

    const original = docData?.originalInvoice || docData?.invoice;
    const fiscal = isEcfDoc(docData);
    const signedNote = isModificationDocument && readSignedNote(docData.ecfData?.signedNoteXml);
    const noteDetail = !signedNote && isModificationDocument && fiscal && original && Number(docData.amount) > 0
        ? noteLines(docData, original, { lines: noteReturnLines(docData, original) }).map((item) => {
            const { base, itbis } = lineCalc(item);
            const adjustment = round2(item.quantity * item.unitPrice - base);
            return { ...item, subtotal: base, printItbis: itbis, printDiscount: Math.max(0, adjustment), printSurcharge: Math.max(0, -adjustment) };
        })
        : null;
    const detail = signedNote?.items || noteDetail;
    if (detail) {
        docData = {
            ...docData,
            items: detail,
            pricesIncludeTax: false,
            itbis: signedNote?.itbis ?? round2(detail.reduce((sum, item) => sum + item.printItbis, 0)),
            total: signedNote?.total ?? round2(detail.reduce((sum, item) => sum + item.subtotal + item.printItbis, 0)),
            ...(signedNote && { montoGravado: signedNote.taxable, montoExento: signedNote.exempt }),
        };
    }

    const headerArgs = { docData, companyProfile, docTitle, numberLabel, docNumber, documentDate: signedNote?.date || documentDate || docData?.createdAt, validUntil, modification: modificationInfo(docType, docData) };
    const parties = {
        customerDetails, docData, emitterInfo,
        leftTitle: docType === 'purchase-voucher' ? (['B11', 'E41'].includes(docData?.issuedVoucher) ? 'Vendedor' : 'Proveedor') : docType === 'purchase-order' ? 'Suplidor' : 'Cliente',
    };
    const drawHeader = () => drawInfoCards(doc, theme, { ...parties, startY: drawDocumentHeader(doc, theme, headerArgs) });
    const newPage = () => { doc.addPage(); return drawHeader(); };
    let cursorY = drawHeader();
    const headerBottom = cursorY;
    const bottomReserve = (docData?.ecfData ? FISCAL_FOOTER : 29) + 3;
    const contentBottom = doc.internal.pageSize.height - bottomReserve;
    const rowPages = [];

    if (isModificationDocument) {
        const notes = [
            docData.noteType && `Tipo: ${docData.noteType}`,
            (docData.originalInvoiceNumber || original?.invoiceNumber || original?.orderNumber) &&
                `Factura original: ${docData.originalInvoiceNumber || original.invoiceNumber || original.orderNumber}`,
            docData.reason && `Motivo: ${docData.reason}`,
            docType === 'credit-note' && docData.lateNote && LATE_NOTE_LEGEND,
        ].filter(Boolean).join('\n');
        cursorY = drawExtraNotes(doc, theme, { startY: cursorY, newPage, contentBottom, title: 'Motivo y referencia', notes, shaded: true });
    }
    if (!isModificationDocument || detail) {
        cursorY = drawItemsTable(doc, theme, {
            items: docData?.items || [],
            currency,
            pricesIncludeTax: docData?.pricesIncludeTax,
            startY: cursorY,
            withNotes: !['purchase-order', 'credit-note', 'debit-note'].includes(docType) && showNotesColumn(companyProfile),
            fiscal,
            topMargin: headerBottom,
            bottomReserve,
            onNewPage: drawHeader,
            rowPages,
        });
    }

    cursorY = drawExtraNotes(doc, theme, {
        startY: cursorY + 3,
        newPage,
        contentBottom,
        title: 'Notas adicionales',
        notes: docData?.notes || docData?.termsAndConditions || docData?.observations,
    });
    drawFinancialSection(doc, theme, {
        docData, currency, newPage, contentBottom, startY: cursorY + 3,
        bankDetails: ['invoice', 'quote'].includes(docType) ? companyProfile?.bankDetails : null,
        lines: detail,
        noteAmount: isModificationDocument ? (docData.amount ?? 0) : undefined,
    });
    drawPageFooters(doc, theme, { docData, currency, rowPages });

    return handleActionOutput(doc, action, `${docType}-${docNumber || 'documento'}.pdf`);
};

export const generateAccountStatementPDF = async ({ entries = [], companyProfile = {}, customer = {}, action = 'view' }) => {
    try {
        await ensurePdfLibraries();
    } catch (error) {
        console.error('Failed to load PDF generation scripts:', error);
        toast.error('No se pudieron cargar las librerías para generar el PDF.');
        return;
    }

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ format: 'a4' });
    const theme = resolveTheme(companyProfile);
    const currency = companyProfile?.currency || 'USD';

    const referenceInvoice = entries[0]?.invoice || {};

    const headerArgs = {
        companyProfile,
        docTitle: 'Estado de Cuenta',
        numberLabel: 'ID Cliente:',
        docNumber: customerTaxId(customer, referenceInvoice) || customer?.customerCode || '',
        documentDate: new Date(),
    };
    const parties = {
        customerDetails: {
            name: customer?.name || referenceInvoice.customerName,
            identificationNumber: customerTaxId(customer, referenceInvoice),
            phone: customer?.phone || referenceInvoice.customerPhone,
            email: customer?.email || referenceInvoice.customerEmail,
            address: customer?.address,
        },
        docData: referenceInvoice,
        emitterInfo: {
            fullName: companyProfile?.contactName || companyProfile?.name,
            cargo: companyProfile?.contactRole || 'Atención al cliente',
        },
    };
    const headerBottom = drawInfoCards(doc, theme, { ...parties, startY: drawDocumentHeader(doc, theme, headerArgs) });
    let cursorY = headerBottom;

    const tableRows = entries.map((entry) => ([
        entry.invoice?.orderNumber || entry.invoice?.invoiceNumber || entry.invoice?.id || '-',
        formatDate(entry.invoice?.billedDate || entry.invoice?.date),
        formatDate(entry.dueDate),
        formatCurrency(entry.total || 0, currency),
        formatCurrency(entry.paid || 0, currency),
        formatCurrency(entry.outstanding || 0, currency),
        entry.status || '',
    ]));

    if (entries.length) {
        doc.autoTable({
            head: [['Documento', 'Emisión', 'Vencimiento', 'Total', 'Pagado', 'Pendiente', 'Estado']],
            body: tableRows,
            startY: cursorY,
            ...documentTableStyles(theme),
            margin: { left: 14, right: 14, top: headerBottom, bottom: 32 },
            willDrawPage: (data) => {
                if (data.pageNumber > 1) drawInfoCards(doc, theme, { ...parties, startY: drawDocumentHeader(doc, theme, headerArgs) });
            },

            columnStyles: {
                0: { cellWidth: 28 },
                1: { cellWidth: 26 },
                2: { cellWidth: 26 },
                3: { halign: 'right', cellWidth: 26 },
                4: { halign: 'right', cellWidth: 26 },
                5: { halign: 'right', cellWidth: 26 },
                6: { cellWidth: 24 },
            },
        });

        cursorY = doc.lastAutoTable.finalY + 10;
    } else {
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(9);
        doc.text('No se registran movimientos pendientes para este cliente.', 14, cursorY + 6);
        cursorY += 20;
    }

    const summary = entries.reduce((acc, entry) => {
        acc.total += Number(entry.total) || 0;
        acc.paid += Number(entry.paid) || 0;
        acc.outstanding += Number(entry.outstanding) || 0;
        return acc;
    }, { total: 0, paid: 0, outstanding: 0 });

    if (cursorY + 34 > doc.internal.pageSize.height - 32) {
        doc.addPage();
        cursorY = drawInfoCards(doc, theme, { ...parties, startY: drawDocumentHeader(doc, theme, headerArgs) });
    }
    doc.setFillColor(...theme.subtleBg);
    doc.rect(110, cursorY, 86, 34, 'F');
    [['Total facturado', summary.total], ['Total pagado', summary.paid], ['Saldo pendiente', summary.outstanding]]
        .forEach(([label, value], i) => {
            const y = cursorY + 8 + i * 9;
            setBodyTextColor(doc, theme);
            doc.setFont('helvetica', i === 2 ? 'bold' : 'normal');
            doc.setFontSize(i === 2 ? 11 : 9);
            doc.text(label, 116, y);
            doc.text(formatCurrency(value, currency), 190, y, { align: 'right' });
        });
    drawPageFooters(doc, theme);

    return handleActionOutput(
        doc,
        action,
        `estado-de-cuenta-${(customer?.name || referenceInvoice.customerName || 'cliente')}.pdf`,
    );
};
