#!/usr/bin/env node
/**
 * Split large data/*.json files into text parts for git, and join them back.
 *
 * Why: the tooling used to push this repo rejects requests over ~4MB
 * (2.95MB passed, 4.6MB failed), and five data files exceed that:
 *   data/countries/US.json, data/countries/BR.json,
 *   data/search/US.json, data/search/BR.json, data/name_categories.json
 * They are stored as <name>.json.part01, .part02, ... (each <= 2.8MB of
 * UTF-8 text, split on character boundaries so every part is valid text),
 * and scripts/build-indexes.mjs reassembles them transparently. A plain
 * .json, when present, takes precedence over parts -- so the Jan 1 data
 * bot, which regenerates plain files, stays authoritative; delete the
 * stale parts after a bot run.
 *
 * Usage:
 *   node scripts/split-large-data.mjs            # split the five files, remove plain
 *   node scripts/split-large-data.mjs <file>...  # split given files, remove plain
 *   node scripts/split-large-data.mjs --join <file>...
 *        # reassemble plain files from parts (e.g. before running the
 *        # Python pipeline, which reads plain .json only); parts are kept
 *
 * Concatenating the parts in order reproduces the original file
 * byte-for-byte (verified by sha256 in the split output).
 */
import { readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const MAX_PART_BYTES = 2_800_000; // safely under the ~4MB push limit
const appDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_FILES = [
  'data/countries/US.json', 'data/countries/BR.json',
  'data/search/US.json', 'data/search/BR.json',
  'data/name_categories.json',
].map((rel) => join(appDir, '..', rel));
const partPath = (p, i) => `${p}.part${String(i).padStart(2, '0')}`;
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

function split(p) {
  const text = readFileSync(p, 'utf8');
  const parts = [];
  let start = 0;
  while (start < text.length) {
    // Largest char slice within the byte budget (binary search on chars).
    let lo = start, hi = text.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (Buffer.byteLength(text.slice(start, mid), 'utf8') <= MAX_PART_BYTES) lo = mid;
      else hi = mid - 1;
    }
    if (lo === start) throw new Error(`cannot split ${p}: single character over budget`);
    parts.push(text.slice(start, lo));
    start = lo;
  }
  // Remove any stale parts from a previous, larger split.
  for (let i = 1; existsSync(partPath(p, i)); i++) rmSync(partPath(p, i));
  parts.forEach((part, i) => writeFileSync(partPath(p, i + 1), part));
  const joined = Buffer.from(parts.join(''), 'utf8');
  const original = readFileSync(p);
  if (sha256(joined) !== sha256(original)) throw new Error(`round-trip mismatch for ${p}`);
  rmSync(p);
  console.log(`${p}: ${original.length} bytes -> ${parts.length} parts ` +
    `(${parts.map((x) => Buffer.byteLength(x, 'utf8')).join(', ')}), sha256 ${sha256(original)}`);
}

function joinParts(p) {
  if (!existsSync(partPath(p, 1))) throw new Error(`no parts found for ${p}`);
  let text = '';
  for (let i = 1; existsSync(partPath(p, i)); i++) text += readFileSync(partPath(p, i), 'utf8');
  writeFileSync(p, text);
  console.log(`${p}: reassembled ${Buffer.byteLength(text, 'utf8')} bytes, sha256 ${sha256(Buffer.from(text, 'utf8'))} (parts kept)`);
}

const args = process.argv.slice(2);
const joinMode = args[0] === '--join';
const files = (joinMode ? args.slice(1) : args);
for (const p of files.length ? files : DEFAULT_FILES) {
  if (joinMode) joinParts(p); else split(p);
}
