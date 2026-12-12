import { loadScript } from './loadScript.js';

let loadingXlsx;

async function sheetJs() {
    if (!loadingXlsx) {
        loadingXlsx = loadScript('https://cdn.sheetjs.com/xlsx-0.20.2/package/dist/xlsx.full.min.js')
            .then(() => {
                if (!window.XLSX?.utils) throw new Error('No se pudo cargar el generador de Excel.');
                return window.XLSX;
            })
            .catch(error => { loadingXlsx = undefined; throw error; });
    }
    return loadingXlsx;
}

export function buildListWorkbook(xlsx, headers, rows, sheetName) {
    const worksheet = xlsx.utils.aoa_to_sheet([headers, ...rows]);
    worksheet['!autofilter'] = { ref: worksheet['!ref'] };
    worksheet['!cols'] = headers.map(header => ({ wch: Math.max(16, header.length + 4) }));
    const workbook = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(workbook, worksheet, sheetName);
    return workbook;
}

export async function exportListExcel({ headers, rows, sheetName, filename = sheetName }) {
    const xlsx = await sheetJs();
    xlsx.writeFile(buildListWorkbook(xlsx, headers, rows, sheetName), `${filename}.xlsx`);
}

export const excelText = value => value == null ? '' : String(value);
export const excelNumber = value =>
    value == null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);
