import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
// @ts-ignore -- no @types/node; vite executes this config in Node
import { readFileSync } from 'node:fs';
// @ts-ignore -- no @types/node; vite executes this config in Node
import { join, dirname } from 'node:path';
// @ts-ignore -- no @types/node; vite executes this config in Node
import { fileURLToPath } from 'node:url';

/* #37: headline counts in index.html meta come from data/manifest.json
   (falling back to summary.json on pre-manifest snapshots), never from
   hand-edited literals that drift from the data. */
function manifestCounts() {
  const dataDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'data');
  let cities = 0; let countries = 0;
  try {
    const m = JSON.parse(readFileSync(join(dataDir, 'manifest.json'), 'utf8'));
    cities = m.coverage.cities; countries = m.coverage.countries;
  } catch {
    const s = JSON.parse(readFileSync(join(dataDir, 'summary.json'), 'utf8'));
    cities = s.total_cities; countries = s.total_countries;
  }
  const fmt = (n: number) => n.toLocaleString('en-US');
  return {
    name: 'manifest-counts',
    transformIndexHtml: (html: string) => html
      .replaceAll('%WSR_CITIES%', fmt(cities))
      .replaceAll('%WSR_COUNTRIES%', fmt(countries)),
  };
}

export default defineConfig({ base: './', plugins: [preact(), manifestCounts()] });
