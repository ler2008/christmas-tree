#!/usr/bin/env node
/**
 * Build the standalone, single-file page that ships to GitHub Pages.
 *
 * `vite build` emits dist/index.html plus hashed JS/CSS/worker chunks. This
 * script inlines the app CSS and JS into web/index.html, gives the MediaPipe
 * worker and vision bundle stable filenames, and copies the local runtime
 * assets (audio / fonts / wasm / model) next to it.
 *
 * Usage: node scripts/build-web.mjs   (run `vite build` first)
 */
import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const web = join(root, 'web');

function fail(message) {
  console.error(`\n✖ ${message}\n`);
  process.exit(1);
}

const distFiles = await readdir(join(dist, 'assets'));
const pick = (prefix) => distFiles.find((name) => name.startsWith(prefix));

const appJs = pick('index-')?.endsWith('.js') ? pick('index-') : [...distFiles].find((n) => n.startsWith('index-') && n.endsWith('.js'));
const appCss = [...distFiles].find((n) => n.startsWith('index-') && n.endsWith('.css'));
const worker = pick('gesture-worker-');
const vision = pick('vision_bundle-');

if (!appJs || !appCss) fail('dist/assets is missing the app bundle; run `vite build` first.');
if (!worker || !vision) fail('dist/assets is missing the MediaPipe chunks.');

const html = await readFile(join(dist, 'index.html'), 'utf8');
// Vite rewrites CSS asset URLs relative to assets/*.css; the page inlines the
// CSS at the document root, so those parent-relative paths must be flattened.
const css = (await readFile(join(dist, 'assets', appCss), 'utf8')).replaceAll('url(../', 'url(./');
let js = await readFile(join(dist, 'assets', appJs), 'utf8');

// Stable asset names: the page is a single file, so the worker paths must not
// depend on Vite hashes.
js = js
  .replaceAll(worker, 'hand-worker.js')
  .replaceAll(vision, 'vision_bundle.js')
  .replace(/<\/script/gi, '<\\/script');

const scriptTag = new RegExp(
  `<script type="module"[^>]*src="[^"]*${appJs.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*></script>`,
);
const styleTag = new RegExp(
  `<link rel="stylesheet"[^>]*href="[^"]*${appCss.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*>`,
);

if (!scriptTag.test(html)) fail(`Could not find the module script tag for ${appJs}.`);
if (!styleTag.test(html)) fail(`Could not find the stylesheet tag for ${appCss}.`);

const inlined = html
  .replace(styleTag, () => `<style>\n${css}\n</style>`)
  .replace(scriptTag, () => `<script type="module">\n${js}\n</script>`);

await mkdir(web, { recursive: true });
await writeFile(join(web, 'index.html'), inlined, 'utf8');
await cp(join(dist, 'assets', worker), join(web, 'hand-worker.js'));
await cp(join(dist, 'assets', vision), join(web, 'vision_bundle.js'));

for (const entry of ['audio', 'fonts', 'mediapipe']) {
  await cp(join(dist, entry), join(web, entry), { recursive: true });
}
await cp(join(dist, 'favicon.svg'), join(web, 'favicon.svg'));

const size = (await readFile(join(web, 'index.html'))).length;
console.log(`✔ web/index.html  ${(size / 1024).toFixed(0)} KB (inlined css ${(css.length / 1024).toFixed(1)} KB + js ${(js.length / 1024).toFixed(1)} KB)`);
console.log(`✔ web/hand-worker.js, web/vision_bundle.js, audio/, fonts/, mediapipe/ refreshed`);
