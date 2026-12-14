import { describe, expect, it } from 'vitest';

import { parseQuestions, QuestionnaireFileError } from './parse';
import { csvWith, xlsxWith, xlsxWithSheets } from './test-files';

describe('parseQuestions', () => {
  it('Excel: la columna titulada "PREGUNTA" aunque sea la tercera, y sin filas vacías', async () => {
    const file = await xlsxWith([
      ['Nº', 'Área', 'PREGUNTA'],
      ['1', 'Cifrado', '¿Ciframos los datos en reposo?'],
      [null, null, null],
      ['2', 'Copias', '¿Cada cuánto hay copias?'],
    ]);

    await expect(parseQuestions(file, 'xlsx')).resolves.toEqual([
      { row: 2, text: '¿Ciframos los datos en reposo?' },
      { row: 4, text: '¿Cada cuánto hay copias?' },
    ]);
  });

  it('Excel sin título reconocible: la primera columna, desde la primera fila', async () => {
    const file = await xlsxWith([
      ['¿Hay MFA?', 'x'],
      ['¿Hay registro de accesos?', 'y'],
    ]);

    await expect(parseQuestions(file, 'xlsx')).resolves.toEqual([
      { row: 1, text: '¿Hay MFA?' },
      { row: 2, text: '¿Hay registro de accesos?' },
    ]);
  });

  it('CSV con punto y coma (el de Excel en español) y título "Question"', async () => {
    const file = csvWith([
      'ID;Question',
      '1;Do you encrypt data at rest?',
      '',
      '2;Do you have MFA?',
    ]);

    await expect(parseQuestions(file, 'csv')).resolves.toEqual([
      { row: 2, text: 'Do you encrypt data at rest?' },
      { row: 4, text: 'Do you have MFA?' },
    ]);
  });

  it('501 preguntas: "tiene más de 500 preguntas"', async () => {
    const file = csvWith(['Pregunta', ...Array.from({ length: 501 }, (_, i) => `¿Pregunta ${i}?`)]);

    await expect(parseQuestions(file, 'csv')).rejects.toThrow('tiene más de 500 preguntas');
  });

  it('un archivo que no es un Excel: "el archivo no se pudo leer"', async () => {
    const error = await parseQuestions(new TextEncoder().encode('no soy un excel'), 'xlsx').catch(
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(QuestionnaireFileError);
    expect(error).toMatchObject({ message: 'el archivo no se pudo leer' });
  });

  it('solo el título: "no tiene preguntas"', async () => {
    await expect(parseQuestions(csvWith(['Pregunta', '', '']), 'csv')).rejects.toThrow(
      'no tiene preguntas',
    );
  });

  it('CSV de una sola columna con comas dentro: cada pregunta entera', async () => {
    const file = csvWith([
      'Pregunta',
      '¿Ciframos los datos en reposo, y en tránsito?',
      '¿Hay MFA, también para los administradores?',
      '¿Hacéis copias diarias?',
    ]);

    await expect(parseQuestions(file, 'csv')).resolves.toEqual([
      { row: 2, text: '¿Ciframos los datos en reposo, y en tránsito?' },
      { row: 3, text: '¿Hay MFA, también para los administradores?' },
      { row: 4, text: '¿Hacéis copias diarias?' },
    ]);
  });

  it('CSV con comas y comillas (el de Google Sheets): la columna "Pregunta" entera', async () => {
    const file = csvWith(['Nº,Pregunta', '1,"¿Ciframos, y en tránsito?"', '2,¿Hay MFA?']);

    await expect(parseQuestions(file, 'csv')).resolves.toEqual([
      { row: 2, text: '¿Ciframos, y en tránsito?' },
      { row: 3, text: '¿Hay MFA?' },
    ]);
  });

  it('CSV de Excel en español guardado en Windows-1252 (no UTF-8): los acentos bien', async () => {
    const file = new Uint8Array(
      Buffer.from(
        'Nº;Pregunta\r\n1;¿Cifráis los datos?\r\n2;¿Año de la última auditoría?\r\n',
        'latin1',
      ),
    );

    await expect(parseQuestions(file, 'csv')).resolves.toEqual([
      { row: 2, text: '¿Cifráis los datos?' },
      { row: 3, text: '¿Año de la última auditoría?' },
    ]);
  });

  it('CSV: una celda "#N/A" o con forma de fecha se lee tal cual', async () => {
    await expect(
      parseQuestions(csvWith(['Pregunta', '#N/A', '2026-01-31']), 'csv'),
    ).resolves.toEqual([
      { row: 2, text: '#N/A' },
      { row: 3, text: '2026-01-31' },
    ]);
  });

  it('Excel con un título encima de la cabecera, tras una hoja de instrucciones: la hoja y la columna buenas', async () => {
    const file = await xlsxWithSheets({
      Instrucciones: [['Responde cada pregunta en la hoja Cuestionario.'], ['Gracias.']],
      Cuestionario: [
        ['Cuestionario de seguridad 2026', null],
        ['Nº', 'Pregunta'],
        ['1', '¿Usáis MFA?'],
        ['2', '¿Hacéis copias?'],
      ],
    });

    await expect(parseQuestions(file, 'xlsx')).resolves.toEqual([
      { row: 3, text: '¿Usáis MFA?' },
      { row: 4, text: '¿Hacéis copias?' },
    ]);
  });

  it('una pregunta de más de 2.000 caracteres: "una pregunta pasa de 2.000 caracteres"', async () => {
    const file = csvWith(['Pregunta', '¿Corta?', `¿${'a'.repeat(2001)}?`]);

    await expect(parseQuestions(file, 'csv')).rejects.toThrow(
      'una pregunta pasa de 2.000 caracteres',
    );
  });
});
