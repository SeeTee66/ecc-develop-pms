/**
 * Minimal, dependency-free PDF writer for the accountant summary (T2.5).
 * It emits a valid PDF 1.4 with Helvetica text on paginated A4 pages — enough for
 * a readable summary, deliberately not a layout engine. Numbers are pre-formatted
 * by the caller so the PDF never does money arithmetic.
 */

const PAGE_WIDTH = 595;
const PAGE_HEIGHT = 842;
const MARGIN = 50;
const LINE_HEIGHT = 16;
const LINES_PER_PAGE = 44;

function escapeText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function contentFor(lines: string[]): string {
  const parts = ['BT', '/F1 11 Tf', `${MARGIN} ${PAGE_HEIGHT - MARGIN} Td`, `${LINE_HEIGHT} TL`];
  for (const line of lines) {
    parts.push(`(${escapeText(line)}) Tj`, 'T*');
  }
  parts.push('ET');
  return parts.join('\n');
}

export function renderSimplePdf(title: string, body: string[]): Buffer {
  const allLines = [title, '', ...body];
  const pages: string[][] = [];
  for (let i = 0; i < allLines.length; i += LINES_PER_PAGE) {
    pages.push(allLines.slice(i, i + LINES_PER_PAGE));
  }
  if (pages.length === 0) pages.push([title]);

  const objects: string[] = [];
  const pageObjectIds: number[] = [];

  // 1: catalog, 2: pages, 3: font, then per page: page object + content object.
  const firstPageId = 4;
  pages.forEach((_, index) => pageObjectIds.push(firstPageId + index * 2));

  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${pageObjectIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`;
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';

  pages.forEach((lines, index) => {
    const pageId = pageObjectIds[index]!;
    const contentId = pageId + 1;
    const stream = contentFor(lines);
    objects[pageId] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] ` +
      `/Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`;
    objects[contentId] = `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`;
  });

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let id = 1; id < objects.length; id += 1) {
    if (!objects[id]) continue;
    offsets[id] = Buffer.byteLength(pdf, 'latin1');
    pdf += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }

  const xrefOffset = Buffer.byteLength(pdf, 'latin1');
  const maxId = objects.length - 1;
  pdf += `xref\n0 ${maxId + 1}\n0000000000 65535 f \n`;
  for (let id = 1; id <= maxId; id += 1) {
    const offset = offsets[id] ?? 0;
    pdf += `${offset.toString().padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${maxId + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(pdf, 'latin1');
}
