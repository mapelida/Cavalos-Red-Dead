import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const build = new URL('.cloudflare/', root);
const assets = new URL('public/', build);
const guide = new URL('guia/', root);
const horses = new URL('cavalos/', assets);
const html = await readFile(new URL('index.html', root), 'utf8');
const horseData = html.match(/<script\b[^>]*\bid="horse-data"[^>]*>([\s\S]*?)<\/script>/);
if (!horseData) throw new Error('Dados dos cavalos ausentes.');

await mkdir(horses, { recursive: true });
await Promise.all([
  writeFile(new URL('horse-ids.json', build), JSON.stringify(JSON.parse(horseData[1]).map(horse => horse.id))),
  writeFile(new URL('index.html', horses), html),
  ...['index.html', 'styles.css', 'tracker.js', 'capa-oeste.jpg', 'cavalos-dia.jpg', 'cavalos-noite.jpg']
    .map(filename => copyFile(new URL(filename, guide), new URL(filename, assets))),
  ...['cavalos-banner-4k.jpg', 'cavalos-banner-noite.png']
    .map(filename => copyFile(new URL(filename, root), new URL(filename, horses))),
]);
