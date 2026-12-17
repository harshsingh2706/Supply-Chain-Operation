/**
 * Tiny dependency-free PDF writer: paginated monospaced text (Courier / Courier-Bold), A4 portrait.
 * Enough for tabular analytics reports; keeps the server bundle free of heavy PDF libraries.
 */
export interface PdfLine {
  text: string;
  bold?: boolean;
  size?: number;
  gapBefore?: number;
}

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = 40;

const sanitize = (s: string) =>
  s
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u00b7/g, ".")
    .replace(/[^\x20-\x7e]/g, "?")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");

export function renderPdf(lines: PdfLine[], footer = ""): Buffer {
  const pages: PdfLine[][] = [[]];
  let y = PAGE_H - MARGIN;
  for (const line of lines) {
    const size = line.size ?? 8.5;
    const lead = size * 1.35 + (line.gapBefore ?? 0);
    if (y - lead < MARGIN + 14) {
      pages.push([]);
      y = PAGE_H - MARGIN;
    }
    y -= lead;
    pages[pages.length - 1].push({ ...line, gapBefore: y });
  }

  const objects: string[] = [];
  const addObj = (body: string) => {
    objects.push(body);
    return objects.length;
  };
  addObj("<< /Type /Catalog /Pages 2 0 R >>"); // 1
  addObj(""); // 2 (filled later)
  addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>"); // 3
  addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold >>"); // 4

  const pageIds: number[] = [];
  pages.forEach((pg, i) => {
    let content = "BT\n";
    for (const l of pg) {
      const size = l.size ?? 8.5;
      content += `/${l.bold ? "F2" : "F1"} ${size} Tf\n1 0 0 1 ${MARGIN} ${l.gapBefore!.toFixed(2)} Tm\n(${sanitize(l.text)}) Tj\n`;
    }
    content += `/F1 7 Tf\n1 0 0 1 ${MARGIN} ${MARGIN - 18} Tm\n(${sanitize(`${footer}   Page ${i + 1} of ${pages.length}`)}) Tj\nET`;
    const contentId = addObj(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  });
  objects[1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;

  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
