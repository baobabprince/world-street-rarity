// og.png is stored base64 (scripts/og.png.b64) because the push tooling
// used to maintain this repo cannot upload binary files; decode at build.
import { readFileSync, writeFileSync } from 'node:fs';
const b64 = readFileSync(new URL('./og.png.b64', import.meta.url), 'utf8').trim();
writeFileSync(new URL('../public/og.png', import.meta.url), Buffer.from(b64, 'base64'));
console.log('og.png written from base64');
