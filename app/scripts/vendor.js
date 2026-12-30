// Copies the PDF viewer library into public/, so that our own site serves it.
import { cpSync, mkdirSync } from 'node:fs';

const from = new URL('../node_modules/pdfjs-dist/', import.meta.url);
const to = new URL('../public/vendor/', import.meta.url);
mkdirSync(to, { recursive: true });
for (const file of ['pdf.min.mjs', 'pdf.worker.min.mjs']) cpSync(new URL(`legacy/build/${file}`, from), new URL(file, to));
for (const dir of ['cmaps', 'standard_fonts', 'wasm']) cpSync(new URL(dir, from), new URL(dir, to), { recursive: true });
