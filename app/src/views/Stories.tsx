import { useEffect, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { loadStories, type StoriesData, type StoryCity } from '../data/client';
import { fmt, PageHead, Skeleton } from '../components/ui';
import { CHAPTERS, barPct, chapterBySlug, chapterNeighbours, divergingPct, ratio } from '../lib/stories';
import { copyText, shareUrl } from '../lib/export';

/* Phase 3: story chapters. Every number comes from stories.json, computed
   at index-build time from ../data (build fails on a missing lookup).
   Each chapter: editorial text, 3-5 live visuals, explore-yourself deep
   links into Atlas/Lab/profiles, caveats at point of use, share link. */

function useStories(): StoriesData | null {
  const [data, setData] = useState<StoriesData | null>(null);
  useEffect(() => { loadStories().then(setData).catch(() => {}); }, []);
  return data;
}

const cityHref = (c: StoryCity) => `#/city/${c.cc}/${c.slug}`;
const cityLabel = (c: StoryCity) => `${c.name} (${c.cc})`;

function Bars({ rows, max }: {
  rows: { label: string; value: number; display: string; cls?: string; href?: string }[];
  max?: number;
}) {
  const m = max ?? Math.max(...rows.map((r) => r.value), 1);
  return (
    <div class="mini-bars">
      {rows.map((r) => (
        <div class="mini-bar-row story-bar-row" key={r.label}>
          <span class="mini-bar-label" dir="auto">
            {r.href ? <a href={r.href}>{r.label}</a> : r.label}
          </span>
          <span class="mini-bar-track">
            <i class={r.cls ?? 'bar-gold'} style={{ width: `${barPct(r.value, m)}%` }} />
          </span>
          <span class="mini-bar-value num">{r.display}</span>
        </div>
      ))}
    </div>
  );
}

function Figure({ title, children, caption }: {
  title: string; children: ComponentChildren; caption?: string;
}) {
  return (
    <figure class="panel story-figure">
      <h3>{title}</h3>
      {children}
      {caption && <figcaption class="muted">{caption}</figcaption>}
    </figure>
  );
}

function Explore({ links }: { links: [string, string][] }) {
  return (
    <div class="story-explore">
      <span class="eyebrow">Explore yourself</span>
      <div>
        {links.map(([label, href]) => <a class="chip" key={href + label} href={href}>{label} →</a>)}
      </div>
    </div>
  );
}

function ShareButton() {
  const [done, setDone] = useState(false);
  return (
    <button class="btn small" onClick={async () => {
      if (await copyText(shareUrl())) { setDone(true); setTimeout(() => setDone(false), 2000); }
    }}>{done ? 'Link copied ✓' : 'Copy chapter link'}</button>
  );
}

function ChapterShell({ slug, hero, children }: {
  slug: string; hero: ComponentChildren; children: ComponentChildren;
}) {
  const meta = chapterBySlug(slug)!;
  const { prev, next } = chapterNeighbours(slug);
  const idx = CHAPTERS.findIndex((c) => c.slug === slug);
  return (
    <main>
      <div class="wrap page-head story-head">
        <div class="eyebrow">Chapter {idx + 1} of {CHAPTERS.length} · {meta.tag}</div>
        <h1>{meta.title}</h1>
        <p>{meta.dek}</p>
        <div class="story-hero-stat">{hero}</div>
        <ShareButton />
      </div>
      <div class="wrap story-body">{children}</div>
      <nav class="wrap story-nav" aria-label="Chapter navigation">
        {prev
          ? <a class="card" href={`#/stories/${prev.slug}`}><span class="muted">← Previous</span><h3>{prev.title}</h3></a>
          : <span />}
        {next
          ? <a class="card" href={`#/stories/${next.slug}`}><span class="muted">Next →</span><h3>{next.title}</h3></a>
          : <a class="card" href="#/stories"><span class="muted">All chapters</span><h3>Back to Stories</h3></a>}
      </nav>
    </main>
  );
}

const P = ({ children }: { children: ComponentChildren }) => <p class="story-p">{children}</p>;
const Caveat = ({ children }: { children: ComponentChildren }) =>
  <p class="story-caveat">{children}</p>;

/* ---------------- 1. Clichés ---------------- */
function Cliches({ d }: { d: StoriesData }) {
  const c = d.cliches;
  const churchGb = c.canons.find((x) => x.cc === 'GB')!;
  const roma = c.canons.find((x) => x.cc === 'IT')!;
  return (
    <ChapterShell slug="cliches" hero={<>
      <span class="num">{churchGb.n}/{churchGb.total}</span> British cities have a Church Road
    </>}>
      <P>Every country keeps a drawer of street names it reaches for without thinking.
        Open the drawer and you find the national canon: a church, a hero, a tree, a direction home.
        The canon is so reliable that a single name can cover nearly every city in the country.</P>
      <Figure title="National canons: share of cities carrying the top name"
        caption="Top shared name per country, from each country's street-name index. Coverage follows OpenStreetMap naming.">
        <Bars max={100} rows={c.canons.map((x) => ({
          label: `${x.name} — ${x.country}`, value: x.pct,
          display: `${fmt(x.pct, 1)}%`, href: `#/name/${encodeURIComponent(x.key)}`,
          cls: 'bar-gold',
        }))} />
      </Figure>
      <P>Italy is the extreme of scale: <a href="#/name/roma">Via Roma</a> alone appears in{' '}
        {fmt(roma.n)} of {fmt(roma.total)} Italian cities. Scandinavia, meanwhile, planted the same tree
        everywhere — the birch belt runs from Denmark to Finland, each country in its own language.</P>
      <Figure title="The birch belt">
        <Bars max={100} rows={c.birch.map((x) => ({
          label: `${x.name} — ${x.country}`, value: x.pct, display: `${fmt(x.pct, 1)}%`,
          href: `#/country/${x.cc}`, cls: 'bar-green',
        }))} />
      </Figure>
      <P>America copy-pastes at continental scale. A “Park” street (Park Avenue, Park Street…)
        appears in {fmt(c.park.us.n)} US cities, and the US median rarity of{' '}
        {fmt(c.park.us_median_rarity, 1)} is the lowest of any country measured — Poland and Russia
        are the only close rivals, each with its own standardized canon. At the other end,{' '}
        <a href={cityHref(c.bangkok)}>Bangkok</a> holds {fmt(c.bangkok.streets)} streets at rarity{' '}
        {fmt(c.bangkok.rarity, 1)}: its commonest name reaches just {c.bangkok.commonest_n} Thai cities.</P>
      <div class="two-col">
        <Figure title="Least original big cities (≥500 streets)"
          caption="All of the bottom eight are US suburbs. Hoffman Estates keeps almost no name to itself.">
          <Bars max={100} rows={c.least_original.map((x) => ({
            label: cityLabel(x), value: x.rarity, display: fmt(x.rarity, 1),
            href: cityHref(x), cls: 'bar-coral',
          }))} />
        </Figure>
        <Figure title="Most original big cities (≥1,000 streets)">
          <Bars max={100} rows={c.most_original.map((x) => ({
            label: cityLabel(x), value: x.rarity, display: fmt(x.rarity, 1),
            href: cityHref(x), cls: 'bar-teal',
          }))} />
        </Figure>
      </div>
      <Figure title="Countries: median city rarity (≥20 cities)"
        caption="Rarity is measured within each country, so this ranks how repetitive naming is inside a country — small or linguistically isolated countries score high almost by construction.">
        <Bars max={100} rows={[
          ...c.country_rarity.least.map((x) => ({
            label: `${x.name} (${fmt(x.cities)} cities)`, value: x.median_rarity,
            display: fmt(x.median_rarity, 1), href: `#/country/${x.cc}`, cls: 'bar-coral' })),
          ...c.country_rarity.most.map((x) => ({
            label: `${x.name} (${fmt(x.cities)} cities)`, value: x.median_rarity,
            display: fmt(x.median_rarity, 1), href: `#/country/${x.cc}`, cls: 'bar-teal' })),
        ]} />
      </Figure>
      <Explore links={[
        ['Church on the Atlas', '#/atlas?name=church'],
        ['Rankings ≥500 streets', '#/cities?min=500'],
        ['Bangkok vs Hoffman Estates', '#/compare?cities=TH/bangkok,US/hoffman-estates'],
        ['Italy profile', '#/country/IT'],
      ]} />
    </ChapterShell>
  );
}

/* ---------------- 2. Exported names ---------------- */
function Exported({ d }: { d: StoriesData }) {
  const e = d.exported;
  const freedom = e.concepts.find((x) => x.id === 'freedom')!;
  const jerusalem = e.place_exports.find((x) => x.key === 'jerusalem')!;
  const themeLabel = (id: string) => e.themes_meta.find((t) => t.id === id)?.label ?? id;
  return (
    <ChapterShell slug="exported-names" hero={<>
      <span class="num">{freedom.countries} countries</span> have a Freedom street
    </>}>
      <P>Some names refuse to stay home. Unified across languages through Wikidata, “Freedom” —
        Liberty, Libertà, Liberdade, Свободы, آزادی, Hürriyet — is the most exported street-name
        concept on Earth, ahead of Peace and School. Each language spells it differently;
        every city means the same thing by it.</P>
      <Figure title="Concepts that crossed borders (countries reached)">
        <Bars rows={e.concepts.map((x) => ({
          label: x.label, value: x.countries, display: fmt(x.countries),
          href: `#/concept/${x.id}`, cls: 'bar-teal',
        }))} />
      </Figure>
      <Figure title="Freedom, in its strongest local forms"
        caption="Cities per language form. The concept page unifies all of them.">
        <Bars rows={freedom.variants.map((v) => ({
          label: `${v.display} (${v.cc})`, value: v.n, display: fmt(v.n),
          href: `#/name/${encodeURIComponent(v.key)}`, cls: 'bar-gold',
        }))} />
      </Figure>
      <P>People travel too, but unevenly. Pasteur beats Columbus by countries while Columbus
        wins on cities — a French scientist quietly out-exported the admiral. And the honours
        list is stark: only {e.women_top.length} women appear in the global top {e.people_total}{' '}
        commemorated people.</P>
      <div class="two-col">
        <Figure title="Most commemorated people (countries)">
          <Bars rows={e.people.map((p) => ({
            label: p.label, value: p.countries, display: `${p.countries} · ${fmt(p.cities)} cities`,
            cls: p.gender === 'female' ? 'bar-coral' : 'bar-violet',
          }))} />
        </Figure>
        <Figure title={`The ${e.women_top.length} women in the top ${e.people_total}`}>
          <Bars rows={e.women_top.map((p) => ({
            label: p.label, value: p.countries, display: `${p.countries} · ${fmt(p.cities)} cities`,
            cls: 'bar-coral',
          }))} />
        </Figure>
      </div>
      <P>Then there is the developer starter pack: the same subdivision names — planets, flowers,
        a golf course, a panorama — planted on every continent. And place-names emigrate:
        “Jerusalem” is a street in {fmt(jerusalem.cities)} cities across {jerusalem.countries}{' '}
        countries, {fmt(jerusalem.top[0][1])} of them in Brazil; Herzl appears in{' '}
        {e.herzl.cities} Israeli cities and {e.herzl_latin.cities} under its Latin spelling abroad.</P>
      <div class="two-col">
        <Figure title="The developer starter pack (countries)"
          caption="Single normalized name forms aggregated across country indexes.">
          <Bars rows={e.starter_pack.map((x) => ({
            label: x.key[0].toUpperCase() + x.key.slice(1), value: x.countries,
            display: `${x.countries} · ${fmt(x.cities)}`, href: `#/name/${x.key}`, cls: 'bar-sky',
          }))} />
        </Figure>
        <Figure title="Place-names abroad (cities)">
          <Bars rows={e.place_exports.map((x) => ({
            label: `${x.key[0].toUpperCase() + x.key.slice(1)} — top: ${x.top[0][0]} ${fmt(x.top[0][1])}`,
            value: x.cities, display: fmt(x.cities), href: `#/name/${x.key}`, cls: 'bar-gold',
          }))} />
        </Figure>
      </div>
      <Figure title="Country DNA: dominant theme among classified top names"
        caption="Share of each country's classified top-250 names. Classification coverage varies; only countries ≥40% classified are shown.">
        <Bars max={100} rows={e.dna.map((x) => ({
          label: `${x.name} — ${themeLabel(x.theme)}`, value: x.share,
          display: `${fmt(x.share, 1)}%`, href: `#/country/${x.cc}`, cls: 'bar-green',
        }))} />
      </Figure>
      <Explore links={[
        ['Freedom footprint on the Atlas', '#/atlas?concept=freedom'],
        ['Freedom concept profile', '#/concept/freedom'],
        ['Jerusalem name profile', '#/name/jerusalem'],
        ['All concepts', '#/names'],
      ]} />
    </ChapterShell>
  );
}

/* ---------------- 3. Prestige & gender ---------------- */
function Prestige({ d }: { d: StoriesData }) {
  const p = d.prestige;
  const founders = p.il_categories[0];
  const women = p.il_categories.find((x) => x.label === 'Commemorated Women')!;
  const rabin = p.il_names[0]; const szenes = p.il_names.find((x) => x.label.includes('Szenes'))!;
  const lenin = p.by_names[0];
  const ilDivide = p.divide[0];
  return (
    <ChapterShell slug="prestige-gender" hero={<>
      <span class="num">{fmt(founders.med_len_m)}m vs {fmt(women.med_len_m)}m</span>{' '}
      founders vs women, Israel
    </>}>
      <P>A street name is an honour; its length is the size of the honour. In Israel, streets
        named for prime ministers and founders run a median {fmt(founders.med_len_m)} m at{' '}
        {fmt(founders.med_width_m, 2)} m wide, {founders.art_pct}% of them arterials. Streets
        honouring women run {fmt(women.med_len_m)} m — {ratio(founders.med_len_m, women.med_len_m)}×
        shorter — and just {women.art_pct}% are arterials. Yitzhak Rabin gets {fmt(rabin.len_m)} m;
        Hannah Szenes gets {fmt(szenes.len_m)} m.</P>
      <Figure title="Israel: median street length by who is honoured"
        caption="Curated name samples joined to street segments in 66 Israeli cities; widths are ML detections.">
        <Bars rows={p.il_categories.map((x) => ({
          label: `${x.label} (${x.sample_names} names · ${x.art_pct}% arterial)`,
          value: x.med_len_m, display: `${fmt(x.med_len_m)} m`, cls: 'bar-violet',
        }))} />
      </Figure>
      <div class="two-col">
        <Figure title="Israel: individual honours">
          <Bars rows={p.il_names.map((x) => ({
            label: `${x.label} · ${x.cities} cities`, value: x.len_m,
            display: `${fmt(x.len_m)} m`, cls: x.category === 'women' ? 'bar-coral' : 'bar-sky',
          }))} />
        </Figure>
        <Figure title="Belarus: Lenin still owns the widest roads">
          <Bars rows={p.by_names.map((x) => ({
            label: `${x.label} · ${x.cities} cities`, value: x.len_m,
            display: `${fmt(x.len_m)} m`, cls: x.category === 'soviet' ? 'bar-coral' : 'bar-teal',
          }))} />
        </Figure>
      </div>
      <P>Belarus is the ideological version of the same geometry: Lenin Street runs{' '}
        {fmt(lenin.len_m)} m while Chekhov gets a lane. Measured as the ratio between the most
        and least prestigious name groups, Israel's divide of {fmt(ilDivide.ratio_gap, 1)}× is the
        widest of the countries measured.</P>
      <Figure title="The prestige divide (ratio, most vs least honoured groups)"
        caption="Ratio of relative street lengths between curated high- and low-prestige name samples.">
        <Bars rows={p.divide.map((x) => ({
          label: `${x.country} — ${x.high_label} vs ${x.low_label}`,
          value: x.ratio_gap, display: `${fmt(x.ratio_gap, 1)}×`,
          href: `#/country/${x.cc}`, cls: 'bar-gold',
        }))} />
      </Figure>
      <P>Who gets honoured at all is its own measure. Among commemorated people linked in each
        country's top-250 names, Italy's women are {fmt(p.gender[0].female_pct, 1)}% (
        {fmt(p.gender[0].weighted_female_pct, 1)}% weighted by cities); the Netherlands reaches{' '}
        {fmt(p.gender[1].weighted_female_pct, 1)}% weighted, carried by its queens; Israel sits at{' '}
        {fmt(p.gender[2].weighted_female_pct, 1)}% weighted.</P>
      <Figure title="Women among commemorated people (weighted by cities)"
        caption={`Top-250 names per country; ${fmt(p.gender_coverage.classified)} of ${fmt(p.gender_coverage.evaluated)} evaluated names classified (${fmt(p.gender_coverage.classified_pct, 1)}%). Shares are among linked people, not all streets.`}>
        <Bars max={100} rows={p.gender.map((g) => ({
          label: `${g.name} (${g.n_female}/${g.n_humans} people)`,
          value: g.weighted_female_pct, display: `${fmt(g.weighted_female_pct, 1)}%`,
          href: `#/country/${g.cc}`, cls: 'bar-coral',
        }))} />
      </Figure>
      <Explore links={[
        ['Israel profile', '#/country/IL'],
        ['Belarus profile', '#/country/BY'],
        ['Italy profile', '#/country/IT'],
        ['Width vs cliché gap in the Lab', '#/lab?view=scatter&x=mean_width&y=cliche_gap&logx=0&min=500'],
      ]} />
    </ChapterShell>
  );
}

/* ---------------- 4. Urban geometry ---------------- */
function Geometry({ d }: { d: StoriesData }) {
  const g = d.geometry;
  const wide = g.width_cities_wide[0]; const narrow = g.width_cities_narrow[0];
  const long = g.length_cities_long[0]; const short = g.length_cities_short[0];
  const bound = Math.max(...[...g.gap_countries_pos, ...g.gap_countries_neg]
    .map((x) => Math.abs(x.gap)), 1);
  const diverging = (rows: typeof g.gap_countries_pos, cls: string) => (
    <div class="mini-bars">
      {rows.map((x) => (
        <div class="mini-bar-row story-bar-row" key={x.cc}>
          <span class="mini-bar-label"><a href={`#/country/${x.cc}`}>{x.name}</a></span>
          <span class="diverging-track">
            <i class="diverging-zero" />
            <i class={`diverging-dot ${cls}`} style={{ left: `${divergingPct(x.gap, bound)}%` }} />
          </span>
          <span class="mini-bar-value num">{x.gap > 0 ? '+' : ''}{fmt(x.gap, 1)}</span>
        </div>
      ))}
    </div>
  );
  return (
    <ChapterShell slug="urban-geometry" hero={<>
      <span class="num">{fmt(short.median_street_m as number, 0)}m vs {fmt((long.median_street_m as number) / 1000, 1)}km</span>{' '}
      median street, Bronte vs Casa Nova
    </>}>
      <P>Street names have a geometry. In most countries the long streets are the generic ones —
        the boulevard gets the cliché, the lane keeps the local name. We call the difference the
        boulevard cliché gap: rarity minus length-weighted rarity. Georgia's long streets are more
        generic in {fmt(g.gap_countries_pos.find((x) => x.cc === 'GE')?.pct ?? 0, 1)}% of its cities;
        Greece inverts the pattern entirely.</P>
      <div class="two-col">
        <Figure title="Long streets, generic names (median gap)"
          caption="Positive: length buys clichés.">
          {diverging(g.gap_countries_pos, 'bar-coral')}
        </Figure>
        <Figure title="Long streets, original names (median gap)"
          caption="Negative: the boulevards are the distinctive ones.">
          {diverging(g.gap_countries_neg, 'bar-teal')}
        </Figure>
      </div>
      <div class="two-col">
        <Figure title="City extremes: generic boulevards (≥500 streets)">
          <Bars rows={g.gap_cities_pos.map((x) => ({
            label: cityLabel(x), value: x.cliche_gap as number,
            display: `+${fmt(x.cliche_gap as number, 1)}`, href: cityHref(x), cls: 'bar-coral',
          }))} />
        </Figure>
        <Figure title="City extremes: original boulevards">
          <Bars rows={g.gap_cities_neg.map((x) => ({
            label: cityLabel(x), value: Math.abs(x.cliche_gap as number),
            display: fmt(x.cliche_gap as number, 1), href: cityHref(x), cls: 'bar-teal',
          }))} />
        </Figure>
      </div>
      <P>Width tells a climate-and-planning story. {wide.name} averages{' '}
        {fmt(wide.mean_width as number, 2)} m per street; {narrow.name} in Arctic Norway manages{' '}
        {fmt(narrow.mean_width as number, 2)} m. Finland's median city is narrower than Saudi
        Arabia's by nearly half. And length: the median street in {short.name}, Sicily, is{' '}
        {fmt(short.median_street_m as number, 1)} m; in {long.name}, Brazil, it runs{' '}
        {fmt(long.median_street_m as number)} m.</P>
      <div class="two-col">
        <Figure title="Widest cities (mean width, ≥300 streets)"
          caption="Microsoft ML road detections; single-city extremes are estimates.">
          <Bars rows={g.width_cities_wide.map((x) => ({
            label: cityLabel(x), value: x.mean_width as number,
            display: `${fmt(x.mean_width as number, 2)} m`, href: cityHref(x), cls: 'bar-gold',
          }))} />
        </Figure>
        <Figure title="Narrowest cities (mean width, ≥300 streets)">
          <Bars rows={g.width_cities_narrow.map((x) => ({
            label: cityLabel(x), value: x.mean_width as number,
            display: `${fmt(x.mean_width as number, 2)} m`, href: cityHref(x), cls: 'bar-sky',
          }))} />
        </Figure>
      </div>
      <Figure title="Country median street width">
        <Bars rows={g.width_countries.map((x) => ({
          label: x.name, value: x.median_width, display: `${fmt(x.median_width, 2)} m`,
          href: `#/country/${x.cc}`, cls: 'bar-gold',
        }))} />
      </Figure>
      <P>Finally, growth has a shape. When a city's built area doubles, its street count grows by
        a power law: in Malaysia and the Philippines the exponent is above 1 — bigger cities invent names
        faster than they grow — while in Denmark, Colombia and the UK it is well below 1, and
        growth mostly repeats the canon.</P>
      <Figure title="Scaling: streets ~ built area^α"
        caption="α > 1: name invention outpaces growth. α < 1: growth repeats existing names.">
        <Bars max={1.4} rows={g.scaling.map((x) => ({
          label: `${x.name} (${fmt(x.cities)} cities, r=${fmt(x.r, 2)})`,
          value: x.exponent, display: fmt(x.exponent, 3),
          href: `#/country/${x.cc}`, cls: x.exponent > 1 ? 'bar-teal' : 'bar-coral',
        }))} />
      </Figure>
      <Explore links={[
        ['Width vs cliché gap scatter', '#/lab?view=scatter&x=mean_width&y=cliche_gap&logx=0&min=500'],
        ['Atlas coloured by width', '#/atlas?metric=mean_width&min=500'],
        ['Built area vs rarity', '#/lab?view=scatter&x=built_area&y=rarity&min=500'],
      ]} />
    </ChapterShell>
  );
}

/* ---------------- 5. Numbered nations ---------------- */
function Numbered({ d }: { d: StoriesData }) {
  const n = d.numbered;
  const colombia = n.countries.find((x) => x.cc === 'CO')!;
  return (
    <ChapterShell slug="numbered-nations" hero={<>
      <span class="num">{fmt(colombia.numbered, 1)}%</span> of Colombian street names are numbers
    </>}>
      <P>Most cities name streets after people, trees and hopes. Some just count. In Colombia{' '}
        {fmt(colombia.numbered, 1)}% of street names are numbered — Calle 45, Carrera 13 — so its
        top named cliché, {n.colombia_top.name}, reaches just {fmt(n.colombia_top.pct, 1)}% of
        cities. There is no canon to repeat; there is a grid to navigate.</P>
      <Figure title="Numbered street names by country (≥20 cities)">
        <Bars max={100} rows={n.countries.map((x) => ({
          label: `${x.name} (${fmt(x.cities)} cities)`, value: x.numbered,
          display: `${fmt(x.numbered, 1)}%`, href: `#/country/${x.cc}`, cls: 'bar-green',
        }))} />
      </Figure>
      <P>Baghdad is the city extreme at {fmt(n.baghdad.numbered, 1)}% numbered across{' '}
        {fmt(n.baghdad.streets)} streets — and still scores rarity {fmt(n.baghdad.rarity, 1)},
        because numbered names are shared with almost no other Iraqi city. Turkey, at{' '}
        {fmt(n.turkey.numbered, 1)}%, mixes both systems: Atatürk avenues above, numbered
        streets below.</P>
      <Figure title="Most numbered big cities (≥500 streets)">
        <Bars max={100} rows={n.cities_top.map((x) => ({
          label: cityLabel(x), value: x.numbered, display: `${fmt(x.numbered, 1)}%`,
          href: cityHref(x), cls: 'bar-gold',
        }))} />
      </Figure>
      <Caveat>Numbered grids also bend other metrics: Colombia's median street length is inflated
        because numbered avenues count as single very long streets. Read length and rarity
        together in numbered nations.</Caveat>
      <Explore links={[
        ['Colombia profile', '#/country/CO'],
        ['Baghdad profile', cityHref(n.baghdad)],
        ['Numbered % in the Lab', '#/lab?view=scatter&x=numbered&y=rarity&logx=0&min=500'],
        ['Atlas coloured by numbered %', '#/atlas?metric=numbered&min=500'],
      ]} />
    </ChapterShell>
  );
}

/* ---------------- 6. Age of cities ---------------- */
function Age({ d }: { d: StoriesData }) {
  const a = d.age;
  const W = 720, H = 240, pad = 44;
  const maxR = Math.max(...a.eras.map((e) => e.median_rarity)) * 1.15;
  const x = (i: number) => pad + (i / (a.eras.length - 1)) * (W - pad * 2);
  const y = (v: number) => H - 34 - (v / maxR) * (H - 70);
  const points = a.eras.map((e, i) => `${x(i)},${y(e.median_rarity)}`).join(' ');
  return (
    <ChapterShell slug="age-of-cities" hero={<>
      <span class="num">{fmt(a.eras[0].median_rarity, 1)} → {fmt(a.eras[4].median_rarity, 1)} → {fmt(a.eras[7].median_rarity, 1)}</span>{' '}
      rarity by founding era
    </>}>
      <P>Old cities invent; nineteenth-century cities copy. Median rarity falls from{' '}
        {fmt(a.eras[0].median_rarity, 1)} for cities founded before year 0 to{' '}
        {fmt(a.eras[4].median_rarity, 1)} for the 1800–1900 cohort — the century of colonial grids,
        industrial suburbs and the standardized national canon — then climbs back to{' '}
        {fmt(a.eras[7].median_rarity, 1)} for cities founded since 2000.</P>
      <Figure title="Median rarity by founding era (cities ≥100 streets)"
        caption={`Founding years exist for ${fmt(a.dated)} of ${fmt(a.total)} cities (${fmt(a.coverage_pct, 1)}%), unevenly by country — read the curve as a pattern, not a census.`}>
        <svg viewBox={`0 0 ${W} ${H}`} class="histogram" role="img"
          aria-label="Line chart of median street-name rarity by founding era">
          <polyline points={points} fill="none" stroke="#e3b341" strokeWidth="2.5" />
          {a.eras.map((e, i) => (
            <g key={e.label}>
              <circle cx={x(i)} cy={y(e.median_rarity)} r="5" fill="#2dd4bf">
                <title>{e.label}: rarity {fmt(e.median_rarity, 1)}, n={fmt(e.n)}</title>
              </circle>
              <text x={x(i)} y={y(e.median_rarity) - 12} textAnchor="middle"
                class="axis-label num">{fmt(e.median_rarity, 1)}</text>
              <text x={x(i)} y={H - 12} textAnchor="middle" class="axis-label">{e.label}</text>
            </g>
          ))}
        </svg>
        <Bars rows={a.eras.map((e) => ({
          label: `${e.label} (n=${fmt(e.n)})`, value: e.median_width,
          display: `${fmt(e.median_width, 2)} m wide`, cls: 'bar-sky',
        }))} />
      </Figure>
      <P>The span is absurd and wonderful: from {a.oldest[0].name}, founded around{' '}
        {fmt(Math.abs(a.oldest[0].founded as number))} BCE, to {a.newest[0].name} in{' '}
        {a.newest[0].founded}. The newest entries are mostly administrative mergers rather than
        new settlements — a founding year is a claim, and the dataset records it as one.</P>
      <div class="two-col">
        <Figure title="Oldest cities in the dataset">
          <Bars rows={a.oldest.map((x) => ({
            label: cityLabel(x), value: Math.abs(x.founded as number),
            display: (x.founded as number) < 0 ? `${fmt(Math.abs(x.founded as number))} BCE` : `${x.founded}`,
            href: cityHref(x), cls: 'bar-gold',
          }))} />
        </Figure>
        <Figure title="Newest founding years">
          <Bars rows={a.newest.map((x) => ({
            label: cityLabel(x), value: x.founded as number, display: `${x.founded}`,
            href: cityHref(x), cls: 'bar-teal',
          }))} />
        </Figure>
      </div>
      <Caveat>Age mixes with country: old-city cohorts are concentrated in particular regions, so
        the era curve is an exploration prompt. The Lab scatter lets you hold country and size
        roughly constant yourself.</Caveat>
      <Explore links={[
        ['Founded year vs rarity scatter', '#/lab?view=scatter&x=founded&y=rarity&logx=0&min=500'],
        ['Jericho profile', cityHref(a.jericho)],
        ['Distributions by era', '#/lab?view=dist&min=500'],
      ]} />
    </ChapterShell>
  );
}

/* ---------------- 7. Israel / Palestine ---------------- */
function IlPs({ d }: { d: StoriesData }) {
  const { il, ps, groups, ps_cities } = d.ilps;
  const psArab = groups.find((g) => g.group === 'arab') ?? groups[0];
  const groupLabel: Record<string, string> = {
    arab: 'Arabic-script majority', jewish: 'Hebrew-script majority',
    mixed: 'Mixed / disputed',
  };
  return (
    <ChapterShell slug="israel-palestine" hero={<>
      <span class="num">{il.cities} + {ps.cities}</span> localities, two naming systems
    </>}>
      <P>This chapter is methodological. The dataset holds {il.cities} localities under IL and{' '}
        {ps.cities} under PS, scored by the same pipeline. Because rarity is measured{' '}
        <em>within</em> each country file, the headline medians — IL {fmt(il.median_rarity, 1)},
        PS {fmt(ps.median_rarity, 1)} — mostly reflect pool size ({il.cities} vs {ps.cities}{' '}
        localities) and script separation, not a ranking of places. The interesting question is
        narrower: how do naming patterns compare when the pool is held constant?</P>
      <P>Overture Maps splits West Bank (<code>XW</code>) and Gaza Strip (<code>XG</code>)
        divisions separately from <code>IL</code>. Under our routing rule, Palestinian Arab
        localities are classified under <code>PS</code> ({ps.cities} localities), while
        Hebrew-script-majority localities (&gt;50% Hebrew script, more Hebrew than Arabic:
        Jerusalem, Ariel, Maale Adumim, Beitar Ilit, Giv&apos;at Ze&apos;ev, Beit Aryeh - Ofarim,
        Modi&apos;in Illit, and Efrat) are classified under <code>IL</code> ({il.cities} localities
        total). Arab and Druze cities inside Israel (such as Nazareth, Sakhnin, and Rahat) remain
        in <code>IL</code>.</P>
      <Figure title="PS Arab localities: script shares and rarity under three pools"
        caption="Medians for PS. Within-group rarity scores names inside PS; IL-pool rarity scores them against shared IL street names.">
        <table class="data">
          <thead><tr>
            <th>Group</th><th class="n">Localities</th><th class="n">Hebrew script</th>
            <th class="n">Arabic script</th><th class="n">Native rarity</th>
            <th class="n">Within-group</th><th class="n">Vs IL pool</th>
            <th class="n">Overlap with IL</th>
          </tr></thead>
          <tbody>
            {groups.map((g) => (
              <tr key={g.group}>
                <td>{groupLabel[g.group] ?? g.group}</td>
                <td class="n num">{g.n}</td>
                <td class="n num">{fmt(g.median_he_script, 1)}%</td>
                <td class="n num">{fmt(g.median_ar_script, 1)}%</td>
                <td class="n num">{fmt(g.median_rarity, 1)}</td>
                <td class="n num">{g.median_within_group == null ? '—' : fmt(g.median_within_group, 1)}</td>
                <td class="n num">{fmt(g.median_il_pool, 1)}</td>
                <td class="n num">{fmt(g.median_il_overlap, 1)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Figure>
      <P>Read plainly: Palestinian Arab localities in PS share almost no street names with the IL
        shared pool (median overlap {fmt(psArab.median_il_overlap, 1)}%), so against that pool
        they score near-maximal rarity ({fmt(psArab.median_il_pool, 1)}). Inside PS itself, the
        small pool ({ps.cities} localities) inflates exclusivity for every city.</P>
      <div class="two-col">
        <Figure title={`Most shared names in IL (of ${il.cities} localities)`}>
          <Bars max={100} rows={il.top_shared.map((t) => ({
            label: t.name, value: t.pct, display: `${t.n} · ${fmt(t.pct, 1)}%`,
            href: `#/name/${encodeURIComponent(t.key)}`, cls: 'bar-sky',
          }))} />
        </Figure>
        <Figure title={`Most shared names in PS (of ${ps.cities} localities)`}>
          <Bars max={100} rows={ps.top_shared.map((t) => ({
            label: t.name, value: t.pct, display: `${t.n} · ${fmt(t.pct, 1)}%`,
            href: `#/name/${encodeURIComponent(t.key)}`, cls: 'bar-teal',
          }))} />
        </Figure>
      </div>
      <Figure title="All PS localities in the dataset"
        caption="Street counts follow OpenStreetMap coverage and vary widely; several localities lack usable polygons in the source and are absent. Hebrew-script-majority localities from Overture XW (including Jerusalem) are classified under IL.">
        <table class="data">
          <thead><tr>
            <th>Locality</th><th>Script group</th><th class="n">Streets</th>
            <th class="n">Native rarity</th><th class="n">Within-group</th>
            <th class="n">Vs IL pool</th><th class="n">IL overlap</th>
          </tr></thead>
          <tbody>
            {ps_cities.map((c) => (
              <tr key={c.slug}>
                <td><a href={`#/city/PS/${c.slug}`}>{c.name}</a></td>
                <td>{groupLabel[c.group] ?? c.group}</td>
                <td class="n num">{fmt(c.streets)}</td>
                <td class="n num">{fmt(c.rarity, 1)}</td>
                <td class="n num">{c.within_group == null ? '—' : fmt(c.within_group, 1)}</td>
                <td class="n num">{fmt(c.il_pool, 1)}</td>
                <td class="n num">{fmt(c.il_overlap, 1)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Figure>
      <Caveat>Coverage is unequal: named-street counts in PS localities are far below IL levels,
        so absence of a name is not proof it does not exist. Group labels describe street-name
        script in the source data only.</Caveat>
      <Explore links={[
        ['IL profile', '#/country/IL'],
        ['PS profile', '#/country/PS'],
        ['PS & IL compare preset', '#/compare?cities=PS/ramallah,PS/gaza,IL/jerusalem,IL/tel-aviv'],
        ['Lab table filtered to PS', '#/lab?view=table&cc=PS&min=20'],
      ]} />
    </ChapterShell>
  );
}

const CHAPTER_VIEWS: Record<string, (props: { d: StoriesData }) => preact.JSX.Element> = {
  'cliches': Cliches,
  'exported-names': Exported,
  'prestige-gender': Prestige,
  'urban-geometry': Geometry,
  'numbered-nations': Numbered,
  'age-of-cities': Age,
  'israel-palestine': IlPs,
};

export function StoryChapter({ slug }: { slug: string }) {
  const d = useStories();
  const View = CHAPTER_VIEWS[slug];
  if (!View || !chapterBySlug(slug)) {
    return (
      <main>
        <PageHead eyebrow="404" title="This chapter does not exist">
          <a href="#/stories">Back to all chapters</a>
        </PageHead>
      </main>
    );
  }
  if (!d) {
    return <main><div class="wrap" style={{ paddingTop: 48 }}><Skeleton lines={10} /></div></main>;
  }
  return <View d={d} />;
}

export function StoriesIndex() {
  const d = useStories();
  const heroStat: Record<string, string> = d ? {
    'cliches': `${d.cliches.canons.find((x) => x.cc === 'GB')!.n}/${d.cliches.canons.find((x) => x.cc === 'GB')!.total} Church Roads`,
    'exported-names': `${d.exported.concepts[0].countries} countries of Freedom`,
    'prestige-gender': `${fmt(d.prestige.il_categories[0].med_len_m)}m vs ${fmt(d.prestige.il_categories.find((x) => x.label === 'Commemorated Women')!.med_len_m)}m`,
    'urban-geometry': `${fmt(d.geometry.length_cities_short[0].median_street_m as number, 0)}m vs ${fmt((d.geometry.length_cities_long[0].median_street_m as number) / 1000, 1)}km streets`,
    'numbered-nations': `${fmt(d.numbered.countries.find((x) => x.cc === 'CO')!.numbered, 1)}% numbered`,
    'age-of-cities': `rarity ${fmt(d.age.eras[0].median_rarity, 1)} → ${fmt(d.age.eras[4].median_rarity, 1)} → ${fmt(d.age.eras[7].median_rarity, 1)}`,
    'israel-palestine': `${d.ilps.il.cities} + ${d.ilps.ps.cities} localities`,
  } : {};
  return (
    <main>
      <PageHead eyebrow="Stories" title="Chapters from the atlas">
        Seven short, visual essays on live data — every number computed from the dataset,
        every chapter ending where your own exploration begins.
      </PageHead>
      <div class="wrap" style={{ paddingTop: 28 }}>
        <div class="card-grid">
          {CHAPTERS.map((c, i) => (
            <a class="card finding" key={c.slug} href={`#/stories/${c.slug}`}>
              <div class={`tag ${c.cls}`}>Chapter {i + 1} · {c.tag}</div>
              <div class="big num" style={{ fontSize: '1.5rem' }}>{heroStat[c.slug] ?? '…'}</div>
              <h3>{c.title}</h3>
              <p>{c.dek}</p>
            </a>
          ))}
        </div>
      </div>
    </main>
  );
}
