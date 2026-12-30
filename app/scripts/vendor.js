// Copies the PDF viewer library into public/, so that our own site serves it.
import { cpSync, mkdirSync } from 'node:fs';

const from = new URL('../node_modules/pdfjs-dist/', import.meta.url);
const to = new URL('../public/vendor/', import.meta.url);
mkdirSync(to, { recursive: true });
for (const file of ['pdf.min.mjs', 'pdf.worker.min.mjs']) cpSync(new URL(`legacy/build/${file}`, from), new URL(file, to));
for (const dir of ['cmaps', 'standard_fonts', 'wasm']) cpSync(new URL(dir, from), new URL(dir, to), { recursive: true });

// Cloudflare's video meeting library and its ready-made screen.
for (const [pkg, name] of [['realtimekit', 'rtk-core.js'], ['realtimekit-ui', 'rtk-ui.js']]) {
  cpSync(new URL(`../node_modules/@cloudflare/${pkg}/dist/browser.js`, import.meta.url), new URL(name, to));
}
