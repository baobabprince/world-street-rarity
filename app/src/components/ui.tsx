import type { ComponentChildren } from 'preact';
import { SearchBox } from './SearchBox';

const NAV = [
  ['atlas', 'Atlas'], ['names', 'Names'], ['cities', 'Cities'],
  ['lab', 'Lab'], ['stories', 'Stories'], ['method', 'Method'],
] as const;

export function Header({ route }: { route: string }) {
  return (
    <header class="site-header">
      <a class="skip-link" href="#main">Skip to content</a>
      <div class="wrap header-inner">
        <a class="brand" href="#/">
          <span class="brand-mark">World Street <em>Rarity</em></span>
          <span class="brand-sub">An atlas of street names</span>
        </a>
        <nav class="main-nav" aria-label="Main">
          {NAV.map(([name, label]) => (
            <a key={name} href={`#/${name}`} class={route === name ? 'active' : ''} aria-current={route === name ? 'page' : undefined}>{label}</a>
          ))}
        </nav>
        <SearchBox />
      </div>
    </header>
  );
}

export function Footer({ updated }: { updated?: string }) {
  return (
    <footer class="site-footer">
      <div class="wrap">
        <span>
          Data: Overture Maps / OpenStreetMap · Microsoft Road Detections (ODbL) · Wikidata
          {updated ? ` · updated ${updated}` : ''}
        </span>
        <span>
          <a href="#/method">Method &amp; caveats</a> ·{' '}
          <a href="https://github.com/baobabprince/world-street-rarity" target="_blank" rel="noopener">GitHub</a> ·{' '}
          <a href="https://baobabprince.github.io/israel-street-rarity/" target="_blank" rel="noopener">Israel deep-dive</a>
        </span>
      </div>
    </footer>
  );
}

export function PageHead({ eyebrow, title, children }: { eyebrow: string; title: string; children?: ComponentChildren }) {
  return (
    <div class="wrap page-head">
      <div class="eyebrow">{eyebrow}</div>
      <h1>{title}</h1>
      {children && <p>{children}</p>}
    </div>
  );
}

export function Skeleton({ lines = 3 }: { lines?: number }) {
  return (
    <div aria-busy="true" aria-label="Loading">
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} class="skeleton" style={{ width: `${92 - i * 14}%`, marginBottom: 10 }} />
      ))}
    </div>
  );
}

export const fmt = (n: number | null | undefined, digits = 0): string =>
  n == null || Number.isNaN(n) ? '—' : n.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits });
