// Records tests/e2e/fixtures/slides.webm: a 30 s generic "lecture" of five slides
// drawn on a canvas, so e2e tests need no downloaded or copyrighted video.
// Run once: node tests/e2e/make-fixture-video.js
import { chromium } from '@playwright/test';
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'slides.webm');
const SLIDES = [
  ['Optimisation basics', 'Loss surface and gradients'],
  ['Gradient descent', 'w <- w - lr * grad L(w)'],
  ['Learning rate', 'Too small: slow. Too large: diverges'],
  ['Momentum', 'v <- b*v + grad;  w <- w - lr*v'],
  ['Summary', 'Pick lr by validation loss'],
];

const browser = await chromium.launch({ channel: 'chromium' });
const page = await browser.newPage();
const base64 = await page.evaluate(async (slides) => {
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext('2d');
  const perSlideMs = 6000;
  const totalMs = perSlideMs * slides.length;
  const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: 'video/webm;codecs=vp8' });
  const chunks = [];
  recorder.ondataavailable = (e) => chunks.push(e.data);
  const start = performance.now();
  recorder.start(1000);
  await new Promise((resolve) => {
    function draw() {
      const elapsed = performance.now() - start;
      const i = Math.min(slides.length - 1, Math.floor(elapsed / perSlideMs));
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, 1280, 720);
      ctx.fillStyle = '#8c1515';
      ctx.fillRect(0, 0, 1280, 110);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 56px Arial';
      ctx.fillText(slides[i][0], 50, 75);
      ctx.fillStyle = '#111111';
      ctx.font = '40px Arial';
      ctx.fillText(slides[i][1], 70, 300);
      ctx.font = '28px monospace';
      ctx.fillText(`slide ${i + 1}/${slides.length}  t=${(elapsed / 1000).toFixed(1)}s`, 70, 660);
      if (elapsed < totalMs) requestAnimationFrame(draw);
      else resolve();
    }
    draw();
  });
  recorder.stop();
  await new Promise((r) => (recorder.onstop = r));
  const buf = await new Blob(chunks, { type: 'video/webm' }).arrayBuffer();
  let bin = '';
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}, SLIDES);
await browser.close();

mkdirSync(path.dirname(OUT), { recursive: true });
writeFileSync(OUT, Buffer.from(base64, 'base64'));
console.info(`wrote ${OUT} (${Math.round(Buffer.from(base64, 'base64').length / 1024)} KB)`);
