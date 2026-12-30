// Draws the script onto canvases: no text layer, no download button.
import * as pdfjs from '/vendor/pdf.min.mjs';
pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.min.mjs';

const box = document.getElementById('pages');
const status = document.getElementById('status');
document.addEventListener('contextmenu', (e) => e.preventDefault());

async function draw(pdf, number, holder) {
  const page = await pdf.getPage(number);
  const width = holder.clientWidth;
  const scale = (width / page.getViewport({ scale: 1 }).width) * Math.min(window.devicePixelRatio || 1, 2);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  holder.style.minHeight = '';
  holder.replaceChildren(canvas);
  await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise;
}

async function open() {
  const res = await fetch(box.dataset.src, { headers: { 'x-osm-viewer': '1' } });
  if (!res.ok) throw new Error('refused');
  const pdf = await pdfjs.getDocument({
    data: await res.arrayBuffer(), isEvalSupported: false,
    cMapUrl: '/vendor/cmaps/', cMapPacked: true, standardFontDataUrl: '/vendor/standard_fonts/', wasmUrl: '/vendor/wasm/',
  }).promise;
  status.textContent = `${pdf.numPages} page${pdf.numPages === 1 ? '' : 's'}`;
  // Pages are drawn as they come near the screen, to spare the phone's memory.
  const watch = new IntersectionObserver((entries) => {
    for (const e of entries.filter((x) => x.isIntersecting)) {
      watch.unobserve(e.target);
      draw(pdf, Number(e.target.dataset.page), e.target).catch(() => { e.target.textContent = 'This page could not be shown.'; });
    }
  }, { rootMargin: '800px' });
  for (let n = 1; n <= pdf.numPages; n++) {
    const holder = document.createElement('div');
    holder.className = 'sheet';
    holder.dataset.page = n;
    holder.style.minHeight = `${box.clientWidth * 1.4}px`;
    box.append(holder);
    watch.observe(holder);
  }
}
open().catch(() => { status.textContent = 'The script could not be opened. Go back and try again.'; });
