// Solo para tests: fabrica cuestionarios de verdad (Excel y CSV) en memoria.
import ExcelJS from 'exceljs';

type Rows = (string | null)[][];

/** Un Excel con estas filas (cada fila, sus celdas; null = celda vacía). */
export const xlsxWith = (rows: Rows) => xlsxWithSheets({ Cuestionario: rows });

/** Un Excel con varias hojas, en este orden. */
export async function xlsxWithSheets(sheets: Record<string, Rows>): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  for (const [name, rows] of Object.entries(sheets)) {
    const sheet = workbook.addWorksheet(name);
    for (const row of rows) sheet.addRow(row.map((cell) => cell ?? undefined));
  }
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

/** Un CSV con estas líneas, tal cual. */
export const csvWith = (lines: string[]) => new TextEncoder().encode(lines.join('\n'));
