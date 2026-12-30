import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';

// The built-in font only holds Latin characters.
const plain = (text) => text.normalize('NFKD').replace(/[^\x20-\x7e]/g, '');

/** Writes the reader's details across every page. Throws if the PDF is protected or damaged. */
export async function stamp(bytes, label) {
  const doc = await PDFDocument.load(bytes);
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const text = plain(label);
  for (const page of doc.getPages()) {
    const { x, y, width, height } = page.getCropBox();
    const size = Math.max(7, Math.min(width, height) / 42);
    const step = font.widthOfTextAtSize(text, size) * 0.9 + 40;
    for (let row = y + 20, i = 0; row < y + height; row += size * 11, i++) {
      for (let col = x - (i % 2) * (step / 2); col < x + width; col += step) {
        page.drawText(text, { x: col, y: row, size, font, rotate: degrees(30), color: rgb(0.35, 0.35, 0.45), opacity: 0.3 });
      }
    }
    page.drawText(text, { x: x + 12, y: y + 8, size: 7, font, color: rgb(0.2, 0.2, 0.3) });
  }
  return doc.save();
}
