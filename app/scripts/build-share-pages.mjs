#!/usr/bin/env node
/* Static OG share stubs for hash routes.
 *
 * Hash fragments never reach a server or a social crawler, so a shared
 * link to #/stories/cliches previews as the homepage. These stub pages
 * carry per-chapter OG/Twitter meta and redirect humans into the app.
 * Generated into public/share/ (gitignored) during prebuild.
 * Chapter metadata mirrors src/lib/stories.ts — keep in sync (a test
 * in src/lib/share-pages.test.ts guards the slug list). */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE = 'https://baobabprince.github.io/world-street-rarity';

export const SHARE_PAGES = [
  { slug: 'cliches', title: 'The clichés', dek: 'Church Road, Via Roma a thousand times, and the Scandinavian birch belt.' },
  { slug: 'exported-names', title: 'Exported names', dek: 'Freedom in 98 countries, Pasteur ahead of Columbus, Jerusalem in Brazil.' },
  { slug: 'prestige-gender', title: 'Prestige & gender', dek: 'Founders get boulevards, women get lanes — measured in metres.' },
  { slug: 'urban-geometry', title: 'Urban geometry', dek: '62-metre lanes in Sicily, 3.1-kilometre avenues in Brazil, and the boulevard cliché gap.' },
  { slug: 'numbered-nations', title: 'Numbered nations', dek: 'Where streets are numbers, not names — Colombia, Baghdad, Turkey.' },
  { slug: 'age-of-cities', title: 'The age of cities', dek: 'Ancient cities invent; 19th-century cities copy; new cities invent again.' },
  { slug: 'israel-palestine', title: 'Israel / Palestine', dek: 'Two naming systems, one dataset: what street-script groups can and cannot tell us.' },
];

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

export function sharePageHtml({ slug, title, dek }) {
  const url = `${SITE}/share/stories/${slug}.html`;
  const target = `../../#/stories/${slug}`;
  const fullTitle = `${title} — World Street Rarity`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(fullTitle)}</title>
<meta name="description" content="${esc(dek)}" />
<link rel="canonical" href="${url}" />
<meta property="og:type" content="article" />
<meta property="og:site_name" content="World Street Rarity" />
<meta property="og:title" content="${esc(fullTitle)}" />
<meta property="og:description" content="${esc(dek)}" />
<meta property="og:url" content="${url}" />
<meta property="og:image" content="${SITE}/og.png" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${esc(fullTitle)}" />
<meta name="twitter:description" content="${esc(dek)}" />
<meta name="twitter:image" content="${SITE}/og.png" />
<meta http-equiv="refresh" content="0; url=${target}" />
</head>
<body>
<p><a href="${target}">${esc(fullTitle)}</a> — ${esc(dek)}</p>
<script>location.replace(${JSON.stringify(target)});</script>
</body>
</html>
`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'share', 'stories');
  rmSync(join(outDir, '..'), { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  for (const page of SHARE_PAGES) {
    writeFileSync(join(outDir, `${page.slug}.html`), sharePageHtml(page));
  }
  console.log(`share pages: ${SHARE_PAGES.length} stubs -> public/share/stories/`);
}
