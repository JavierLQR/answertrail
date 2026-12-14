import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';

import { buildExport, ExportTooWideError } from './export';
import { xlsxWith } from './test-files';
import type { QuestionRecord } from './types';

const question = (row: number, overrides: Partial<QuestionRecord> = {}): QuestionRecord => ({
  questionnaireId: 'q_01KCB8Z7V3M4N5P6Q7R8S9T0VW',
  questionId: String(row).padStart(4, '0'),
  companyId: 'acme',
  correlationId: 'c-1',
  uploadedBy: 'u_ana',
  row,
  text: `Pregunta ${row}`,
  status: 'ANSWERED',
  answer: 'Sí.',
  citations: [],
  ...overrides,
});

/** Lee el Excel exportado: las celdas de una fila, como texto. */
async function rowsOf(bytes: Uint8Array, sheetIndex = 0) {
  const workbook = new ExcelJS.Workbook();
  type XlsxInput = Parameters<typeof workbook.xlsx.load>[0];
  await workbook.xlsx.load(Buffer.from(bytes) as unknown as XlsxInput);
  const sheet = workbook.worksheets[sheetIndex]!;
  return (row: number) =>
    (sheet.getRow(row).values as unknown[])
      .slice(1)
      .map((value) => (value == null ? '' : String(value)));
}

describe('buildExport (el original con Respuesta, Evidencia y Estado)', () => {
  it('Excel con un título encima: los títulos en la fila de la cabecera, y cada respuesta en su fila', async () => {
    const original = await xlsxWith([
      ['Cuestionario de seguridad 2026', null],
      ['Nº', 'Pregunta'],
      ['1', '¿Usáis MFA?'],
      ['2', '¿Hacéis copias?'],
    ]);

    const exported = await buildExport(original, 'xlsx', { sheet: 0, headerRow: 2 }, [
      question(3, {
        answer: 'Sí, con MFA.',
        citations: [
          { documentId: 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VA', documentName: 'politica.pdf', page: 3 },
          { documentId: 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VB', documentName: 'iso.pdf', page: 7 },
        ],
      }),
      question(4, { status: 'TO_REVIEW', answer: undefined, reason: 'sin evidencia' }),
    ]);

    const row = await rowsOf(exported);
    expect(row(1)).toEqual(['Cuestionario de seguridad 2026']);
    expect(row(2)).toEqual(['Nº', 'Pregunta', 'Respuesta', 'Evidencia', 'Estado']);
    expect(row(3)).toEqual([
      '1',
      '¿Usáis MFA?',
      'Sí, con MFA.',
      'politica.pdf · pág. 3; iso.pdf · pág. 7',
      'Respondida',
    ]);
    expect(row(4)).toEqual(['2', '¿Hacéis copias?', '', '', 'Por revisar']);
  });

  it('un CSV con ";" guardado en Windows-1252: sale un .xlsx con sus filas y las tres columnas', async () => {
    const original = new Uint8Array(Buffer.from('Nº;Pregunta\r\n1;¿Cifráis?\r\n', 'latin1'));

    const exported = await buildExport(original, 'csv', { sheet: 0, headerRow: 1 }, [
      question(2, { status: 'REVIEWED', answer: 'Sí, AES-256.' }),
    ]);

    const row = await rowsOf(exported);
    expect(row(1)).toEqual(['Nº', 'Pregunta', 'Respuesta', 'Evidencia', 'Estado']);
    expect(row(2)).toEqual(['1', '¿Cifráis?', 'Sí, AES-256.', '', 'Revisada']);
  });

  it('una respuesta con comas, comillas y saltos de línea llega igual', async () => {
    const answer = 'Sí, "siempre".\nCon MFA, también; y copias.';
    const original = await xlsxWith([['Pregunta'], ['¿MFA?']]);

    const exported = await buildExport(original, 'xlsx', { sheet: 0, headerRow: 1 }, [
      question(2, { answer }),
    ]);

    expect((await rowsOf(exported))(2)[1]).toBe(answer);
  });

  it('uno de antes del paso 6 (sin hoja ni cabecera guardadas): la primera hoja, sin títulos', async () => {
    const original = await xlsxWith([['¿MFA?'], ['¿Copias?']]);

    const exported = await buildExport(original, 'xlsx', undefined, [question(1), question(2)]);

    const row = await rowsOf(exported);
    expect(row(1)).toEqual(['¿MFA?', 'Sí.', '', 'Respondida']);
  });

  it('un título combinado (A1:H1) sobre datos en A–D: las columnas nuevas van en E, F y G', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Cuestionario');
    sheet.addRow(['Cuestionario de seguridad 2026']);
    sheet.mergeCells('A1:H1');
    sheet.addRow(['Nº', 'Área', 'Pregunta', 'Notas']);
    sheet.addRow(['1', 'Acceso', '¿MFA?', '']);
    const original = new Uint8Array(await workbook.xlsx.writeBuffer());

    const exported = await buildExport(original, 'xlsx', { sheet: 0, headerRow: 2 }, [question(3)]);

    const row = await rowsOf(exported);
    expect(row(2)).toEqual(['Nº', 'Área', 'Pregunta', 'Notas', 'Respuesta', 'Evidencia', 'Estado']);
  });

  it('una celda solo con formato muy a la derecha (XFD1) no saca las columnas de la hoja', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Cuestionario');
    sheet.addRow(['Pregunta']);
    sheet.addRow(['¿MFA?']);
    sheet.getCell('XFD1').fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFFFFF00' },
    };
    const original = new Uint8Array(await workbook.xlsx.writeBuffer());

    const exported = await buildExport(original, 'xlsx', { sheet: 0, headerRow: 1 }, [question(2)]);

    expect((await rowsOf(exported))(1).slice(0, 4)).toEqual([
      'Pregunta',
      'Respuesta',
      'Evidencia',
      'Estado',
    ]);
  });

  it('datos hasta el final de la hoja (no caben tres columnas más): un error que se entiende', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Cuestionario');
    sheet.addRow(['Pregunta']);
    sheet.addRow(['¿MFA?']);
    sheet.getCell('XFB2').value = 'dato';
    const original = new Uint8Array(await workbook.xlsx.writeBuffer());

    await expect(
      buildExport(original, 'xlsx', { sheet: 0, headerRow: 1 }, [question(2)]),
    ).rejects.toBeInstanceOf(ExportTooWideError);
  });

  it('los títulos nuevos copian el formato de la cabecera', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Cuestionario');
    sheet.addRow(['Pregunta']).getCell(1).font = { bold: true };
    sheet.addRow(['¿MFA?']);
    const original = new Uint8Array(await workbook.xlsx.writeBuffer());

    const exported = await buildExport(original, 'xlsx', { sheet: 0, headerRow: 1 }, [question(2)]);

    const result = new ExcelJS.Workbook();
    type XlsxInput = Parameters<typeof result.xlsx.load>[0];
    await result.xlsx.load(Buffer.from(exported) as unknown as XlsxInput);
    expect(result.worksheets[0]!.getCell('B1').font).toMatchObject({ bold: true });
  });
});
