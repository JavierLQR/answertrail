// Solo para tests: fabrica PDFs de verdad, con una página por texto ('' = página en blanco).
import { PDFDocument, StandardFonts } from 'pdf-lib';

export async function pdfWithPages(texts: string[]): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const text of texts) {
    const page = pdf.addPage([400, 300]);
    if (text) page.drawText(text, { x: 20, y: 250, size: 12, font });
  }
  return pdf.save();
}
