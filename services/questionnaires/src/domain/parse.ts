// Lee las preguntas de un cuestionario (Excel o CSV). La columna de preguntas es la titulada
// "Pregunta" o "Question" (sin mayúsculas), buscada en las primeras filas de cada hoja, porque suele
// haber un título encima o una hoja de instrucciones delante. Si no hay ninguna, la primera columna de
// la primera hoja. Una pregunta por fila, y las filas vacías se saltan.
import { Readable } from 'node:stream';
import ExcelJS from 'exceljs';

import type { QuestionnaireFormat } from './types';

const MAX_QUESTIONS = 500;
/** Algo más largo no es una pregunta, y además no cabría en su evento. */
const MAX_QUESTION_LENGTH = 2000;
const HEADER = /^(pregunta|question)s?$/i;
/** En cuántas filas de cada hoja se busca la cabecera. */
const HEADER_ROWS = 20;
/** Cuántas filas de un CSV se miran para saber su separador. */
const SAMPLE_ROWS = 20;
/** Un separador que nunca aparece: el CSV es de una sola columna. */
const NO_DELIMITER = '\u0001';

/** Un archivo que no sirve (ilegible, vacío o demasiado largo): falla con este motivo. */
export class QuestionnaireFileError extends Error {}

type Sheet = string[][];

/** Dónde estaban las preguntas: la hoja (desde 0) y la fila de la cabecera (desde 1; 0 si no había). */
export type QuestionsLayout = { sheet: number; headerRow: number };

/** Las preguntas, y dónde estaban (para escribir las respuestas en su sitio al exportar). */
export async function readQuestionnaire(
  bytes: Uint8Array,
  format: QuestionnaireFormat,
): Promise<{ questions: { row: number; text: string }[]; layout: QuestionsLayout }> {
  const sheets = (await readWorkbook(bytes, format)).worksheets.map(rowsOf);
  const { index, headerRow, column } = findHeader(sheets);
  const sheet = sheets[index] ?? [];

  const questions: { row: number; text: string }[] = [];
  for (let index = headerRow + 1; index < sheet.length; index += 1) {
    const text = sheet[index]?.[column] ?? '';
    if (!text) continue;
    if (text.length > MAX_QUESTION_LENGTH) {
      throw new QuestionnaireFileError('una pregunta pasa de 2.000 caracteres');
    }
    questions.push({ row: index + 1, text });
  }
  if (questions.length === 0) throw new QuestionnaireFileError('no tiene preguntas');
  if (questions.length > MAX_QUESTIONS) {
    throw new QuestionnaireFileError(`tiene más de ${MAX_QUESTIONS} preguntas`);
  }
  return { questions, layout: { sheet: index, headerRow: headerRow + 1 } };
}

export async function parseQuestions(
  bytes: Uint8Array,
  format: QuestionnaireFormat,
): Promise<{ row: number; text: string }[]> {
  return (await readQuestionnaire(bytes, format)).questions;
}

/** La primera hoja con una cabecera "Pregunta" en sus primeras filas; si no, la primera columna. */
function findHeader(sheets: Sheet[]): { index: number; headerRow: number; column: number } {
  for (const [index, sheet] of sheets.entries()) {
    for (let row = 0; row < Math.min(sheet.length, HEADER_ROWS); row += 1) {
      const column = (sheet[row] ?? []).findIndex((cell) => HEADER.test(cell));
      if (column >= 0) return { index, headerRow: row, column };
    }
  }
  return { index: 0, headerRow: -1, column: 0 };
}

/** El libro del cuestionario, sea Excel o CSV (el CSV, como una hoja). También para exportar. */
export async function readWorkbook(
  bytes: Uint8Array,
  format: QuestionnaireFormat,
): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook();
  try {
    if (format === 'xlsx') {
      // exceljs tipa load() con el Buffer de antes de Node 22; en ejecución acepta este.
      type XlsxInput = Parameters<typeof workbook.xlsx.load>[0];
      await workbook.xlsx.load(Buffer.from(bytes) as unknown as XlsxInput);
    } else {
      const text = decode(bytes);
      await workbook.csv.read(Readable.from([text]), {
        parserOptions: { delimiter: pickDelimiter(text) },
        map: (value: unknown) => value, // tal cual: sin esto, "#N/A" o "2026-01-31" se transforman
      });
    }
  } catch {
    throw new QuestionnaireFileError('el archivo no se pudo leer');
  }
  return workbook;
}

/** Las filas de una hoja, con el texto de cada celda (los huecos quedan vacíos). */
function rowsOf(worksheet: ExcelJS.Worksheet): Sheet {
  const rows: Sheet = [];
  worksheet.eachRow((row, number) => {
    rows[number - 1] = (row.values as unknown[]).slice(1).map((value) => cellText(value));
  });
  return rows;
}

/** UTF-8 si lo es; si no, Windows-1252: el "CSV (delimitado por comas)" de Excel en español. */
function decode(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/**
 * El separador de un CSV: el que sale en la primera fila y el mismo número de veces en casi todas
 * las demás (sin contar los que van entre comillas). Si ninguno, es de una sola columna: una pregunta
 * con comas no se parte.
 */
function pickDelimiter(text: string): string {
  const candidates = [';', ',', '\t'] as const;
  const empty = () => ({ ';': 0, ',': 0, '\t': 0 });
  const rows: ReturnType<typeof empty>[] = [];
  let counts = empty();
  let quoted = false;
  let blank = true;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    if (!quoted && (char === '\n' || char === '\r')) {
      if (!blank) rows.push(counts);
      if (rows.length === SAMPLE_ROWS) break;
      counts = empty();
      blank = true;
      continue;
    }
    if (!quoted && char in counts) counts[char as keyof typeof counts] += 1;
    if (char.trim()) blank = false;
  }
  if (!blank) rows.push(counts);
  const [first] = rows;
  return (
    candidates.find(
      (delimiter) =>
        first !== undefined &&
        first[delimiter] > 0 &&
        rows.filter((row) => row[delimiter] === first[delimiter]).length >= rows.length * 0.8,
    ) ?? NO_DELIMITER
  );
}

/** El texto de una celda, sea texto, número, fórmula o texto enriquecido. */
function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    const cell = value as { richText?: { text: string }[]; result?: unknown; text?: string };
    if (cell.richText)
      return cell.richText
        .map((part) => part.text)
        .join('')
        .trim();
    if (cell.result !== undefined) return String(cell.result).trim();
    if (cell.text !== undefined) return String(cell.text).trim();
  }
  return String(value).trim();
}
