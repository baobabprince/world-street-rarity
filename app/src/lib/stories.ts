/** Story chapter metadata + pure helpers (phase 3). Numbers live in
 *  stories.json, computed at index-build time; this file only carries
 *  editorial structure so routes/cards/nav agree. */

export interface ChapterMeta {
  slug: string; title: string; tag: string; cls: string;
  dek: string;
}

export const CHAPTERS: ChapterMeta[] = [
  { slug: 'cliches', title: 'The clichés', tag: 'National canons', cls: 'tag-gold',
    dek: 'Church Road, Via Roma a thousand times, and the Scandinavian birch belt.' },
  { slug: 'exported-names', title: 'Exported names', tag: 'Names that travel', cls: 'tag-teal',
    dek: 'Freedom in 99 countries, Pasteur ahead of Columbus, Jerusalem in Brazil.' },
  { slug: 'prestige-gender', title: 'Prestige & gender', tag: 'Who gets the boulevard', cls: 'tag-violet',
    dek: 'Founders get boulevards, women get lanes — measured in metres.' },
  { slug: 'urban-geometry', title: 'Urban geometry', tag: 'The shape of cities', cls: 'tag-sky',
    dek: '62-metre lanes in Sicily, 3.1-kilometre avenues in Brazil, and the boulevard cliché gap.' },
  { slug: 'numbered-nations', title: 'Numbered nations', tag: 'Streets as coordinates', cls: 'tag-green',
    dek: 'Where streets are numbers, not names — Colombia, Baghdad, Turkey.' },
  { slug: 'age-of-cities', title: 'The age of cities', tag: '11,600 years of names', cls: 'tag-coral',
    dek: 'Ancient cities invent; 19th-century cities copy; new cities invent again.' },
  { slug: 'israel-palestine', title: 'Israel / Palestine', tag: 'A methodological chapter', cls: 'tag-gold',
    dek: 'Two naming systems, one dataset: what street-script groups can and cannot tell us.' },
];

export const chapterBySlug = (slug: string): ChapterMeta | undefined =>
  CHAPTERS.find((c) => c.slug === slug);

export function chapterNeighbours(slug: string): { prev?: ChapterMeta; next?: ChapterMeta } {
  const i = CHAPTERS.findIndex((c) => c.slug === slug);
  if (i < 0) return {};
  return { prev: CHAPTERS[i - 1], next: CHAPTERS[i + 1] };
}

/** Width % for a bar against a max (clamped, NaN-safe). */
export function barPct(value: number, max: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0) return 0;
  return Math.max(0, Math.min(100, (value / max) * 100));
}

/** Position % on a diverging scale centred at 0 (boulevard cliché gap). */
export function divergingPct(value: number, bound: number): number {
  if (!Number.isFinite(value) || bound <= 0) return 50;
  return Math.max(0, Math.min(100, 50 + (value / bound) * 50));
}

/** Ratio with one decimal, guarding zero denominators. */
export function ratio(a: number, b: number): number | null {
  if (!b) return null;
  return Math.round((a / b) * 10) / 10;
}

/** Era bucket index for a founding year (matches build-indexes ERAS). */
export function eraIndex(year: number): number {
  const bounds = [0, 1000, 1500, 1800, 1900, 1950, 2000];
  const i = bounds.findIndex((b) => year < b);
  return i < 0 ? bounds.length : i;
}
