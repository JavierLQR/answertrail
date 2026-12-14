// El Excel exportado: el original tal cual (Excel o CSV, que sale como .xlsx), con tres columnas a la
// derecha de las que tenía: "Respuesta", "Evidencia" (documento y página) y "Estado". Los títulos van
// en la fila de la cabecera, si la había, y cada respuesta en la fila de su pregunta.
import type ExcelJS from 'exceljs';

import { type QuestionsLayout, readWorkbook } from './parse';
import type { QuestionnaireFormat, QuestionRecord } from './types';

const TITLES = ['Respuesta', 'Evidencia', 'Estado'];
/** La última columna de una hoja de Excel (XFD). */
const MAX_COLUMNS = 16_384;

/** No caben tres columnas más a la derecha de lo que tiene la hoja. */
export class ExportTooWideError extends Error {
  constructor() {
    super('el cuestionario no tiene sitio para tres columnas más');
    this.name = 'ExportTooWideError';
  }
}
const STATUS: Record<QuestionRecord['status'], string> = {
  HELD: 'Pendiente',
  PENDING: 'Pendiente',
  WAITING: 'Pendiente',
  ANSWERED: 'Respondida',
  TO_REVIEW: 'Por revisar',
  REVIEWED: 'Revisada',
};

export async function buildExport(
  original: Uint8Array,
  format: QuestionnaireFormat,
  layout: QuestionsLayout | undefined,
  questions: QuestionRecord[],
): Promise<Uint8Array> {
  const workbook = await readWorkbook(original, format);
  // Sin dónde estaban (cuestionarios de antes del paso 6): la primera hoja, sin títulos.
  const sheet = workbook.worksheets[layout?.sheet ?? 0] ?? workbook.addWorksheet('Cuestionario');
  const headerRow = layout?.headerRow ?? 0;
  // A la derecha de la última celda con valor de la cabecera y de las preguntas (no de columnCount,
  // que cuenta celdas solo con formato y las tapadas por una combinación).
  const rows = [...(headerRow > 0 ? [headerRow] : []), ...questions.map((q) => q.row)];
  const first = lastValueColumn(sheet, rows) + 1;
  if (first + TITLES.length - 1 > MAX_COLUMNS) throw new ExportTooWideError();

  if (headerRow > 0) {
    const header = sheet.getRow(headerRow);
    const lastTitle = lastValueColumn(sheet, [headerRow]);
    // Los títulos nuevos, con el formato de la cabecera (negrita, fondo…).
    const style = lastTitle > 0 ? structuredClone(header.getCell(lastTitle).style) : undefined;
    TITLES.forEach((title, i) => {
      const cell = header.getCell(first + i);
      cell.value = title;
      if (style) cell.style = style;
    });
  }
  for (const question of questions) {
    const row = sheet.getRow(question.row);
    row.getCell(first).value = question.answer ?? '';
    row.getCell(first + 1).value = (question.citations ?? [])
      .map((citation) => `${citation.documentName} · pág. ${citation.page}`)
      .join('; ');
    row.getCell(first + 2).value = STATUS[question.status];
  }
  sheet.getColumn(first).width = 60;
  sheet.getColumn(first).alignment = { wrapText: true, vertical: 'top' };
  sheet.getColumn(first + 1).width = 40;
  sheet.getColumn(first + 2).width = 14;

  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

/** La última columna con valor en estas filas (0 si ninguna). */
function lastValueColumn(sheet: ExcelJS.Worksheet, rows: number[]): number {
  let last = 0;
  for (const number of rows) {
    sheet.getRow(number).eachCell((cell, column) => {
      if (cell.isMerged && cell.master !== cell) return; // tapada por una combinación
      if (cell.value === null || cell.value === undefined || cell.value === '') return;
      last = Math.max(last, column);
    });
  }
  return last;
}
