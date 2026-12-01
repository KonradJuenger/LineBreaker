import { readFile } from 'node:fs/promises';
import { extractLines, type PositionedText } from '../core/verification';
import type { DocumentSnapshot } from '../shared/types';
export async function readPdfLines(path: string, snapshot: DocumentSnapshot) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const data = new Uint8Array(await readFile(path));
  const settings={ data, isEvalSupported:false, useSystemFonts:false, disableFontFace:true };
  const pdf = await getDocument(settings).promise;
  try {
    if (pdf.numPages!==1) throw new Error('Expected a single text frame PDF.');
    const page=await pdf.getPage(1); const content=await page.getTextContent();
    return extractLines(content.items.filter((item): item is typeof item & PositionedText => 'str' in item),snapshot);
  } finally {await pdf.destroy();}
}
