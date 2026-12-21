import { useEffect, useState } from 'preact/hooks';
import { loadSummary, type SlimSummary } from '../data/client';
import { SearchBox } from '../components/SearchBox';
import { fmt, Skeleton } from '../components/ui';

/* Mini-visual: paired bars for a finding card. Values are data-derived. */
function Bars({ rows }: { rows: { label: string; value: number; display: string; cls: string }[] }) {
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <div class="mini-bars" aria-hidden="true">
      {rows.map((r) => (
        <div class="mini-bar-row" key={r.label}>
          <span class="mini-bar-label">{r.label}</span>
          <span class="mini-bar-track"><i class={r.cls} style={{ width: `${(r.value / max) * 100}%` }} /></span>
          <span class="mini-bar-value num">{r.display}</span>
        </div>
      ))}
    </div>
  );
}

function rarityColor(v: number): string {
  if (v < 35) return '#fb7185';
  if (v < 50) return '#e3b341';
  if (v < 65) return '#a3c14a';
  return '#2dd4bf';
}

/* World teaser: country centres from the slim summary, equirectangular. */
function WorldTeaser({ summary }: { summary: SlimSummary }) {
  const W = 1060, H = 420;
  const x = (lon: number) => ((lon + 180) / 360) * W;
  const y = (lat: number) => ((90 - lat) / 180) * H;
  const countries = summary.countries.filter((c) => !c.benchmark);
  return (
    <figure class="world-teaser">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="World map of countries coloured by median street-name rarity"
           style={{ width: '100%', height: 'auto', display: 'block' }}>
        {[-60, -30, 0, 30, 60].map((lat) => (
          <line key={lat} x1={0} x2={W} y1={y(lat)} y2={y(lat)} stroke="#1a2634" strokeDasharray="2 6" />
        ))}
        {countries.map((c) => (
          <a key={c.code} href={`#/country/${c.code}`}>
            <circle cx={x(c.center[1])} cy={y(c.center[0])}
                    r={3 + Math.sqrt(c.cities) / 6}
                    fill={rarityColor(c.median_rarity)} opacity="0.85">
              <title>{c.name}: median rarity {c.median_rarity}, {fmt(c.cities)} cities</title>
            </circle>
          </a>
        ))}
      </svg>
      <figcaption>
        <span>Median rarity by country — <span style={{ color: '#fb7185' }}>copy-pasted</span> to{' '}
        <span style={{ color: '#2dd4bf' }}>original</span>. Dot size = cities measured. Click a country.</span>
        <a href="#/atlas">Open the Atlas →</a>
      </figcaption>
    </figure>
  );
}

export function Home() {
  const [summary, setSummary] = useState<SlimSummary | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => { loadSummary().then(setSummary).catch(() => setError(true)); }, []);
  const t = summary?.totals;
  const f = summary?.findings;

  const findings = f ? [
    {
      tag: 'The clichés', cls: 'tag-gold', href: '#/name/church',
      big: `${f.church.gb[0]} / ${f.church.gb[1]}`,
      title: 'Church Road, everywhere',
      body: `Nearly every British city has one. In South Africa, Church/Kerk Street scores a perfect ${f.church.za[0]} of ${f.church.za[1]}.`,
      bars: [
        { label: 'UK cities with Church Road', value: f.church.gb[0] / f.church.gb[1] * 100, display: `${Math.round(f.church.gb[0] / f.church.gb[1] * 100)}%`, cls: 'bar-gold' },
        { label: 'South Africa', value: 100, display: '100%', cls: 'bar-teal' },
      ],
    },
    {
      tag: 'Exported names', cls: 'tag-teal', href: '#/concept/freedom',
      big: `${f.freedom.countries} countries`,
      title: 'Freedom is the most exported street name',
      body: `Liberty, Libertà, Свободы, آزادی, Hürriyet — one concept, ${fmt(f.freedom.cities)} cities across languages.`,
      bars: [
        { label: 'Freedom / Liberty', value: f.freedom.countries, display: `${f.freedom.countries}`, cls: 'bar-teal' },
        { label: 'Peace', value: f.freedom.peace_countries, display: fmt(f.freedom.peace_countries), cls: 'bar-sky' },
        { label: 'School', value: f.freedom.school_countries, display: fmt(f.freedom.school_countries), cls: 'bar-gold' },
      ],
    },
    {
      tag: 'Originality', cls: 'tag-coral', href: '#/city/TH/bangkok',
      big: fmt(f.bangkok.rarity, 1),
      title: 'Bangkok never repeats itself',
      body: `${fmt(f.bangkok.streets)} streets, ${fmt(f.bangkok.exclusive, 1)}% found in no other Thai city. Its commonest name reaches just ${f.bangkok.commonest_n} cities.`,
      bars: [
        { label: 'Exclusive to Bangkok', value: f.bangkok.exclusive, display: `${fmt(f.bangkok.exclusive, 1)}%`, cls: 'bar-coral' },
      ],
    },
    {
      tag: 'Copy-paste', cls: 'tag-sky', href: '#/name/park',
      big: fmt(f.park.us_cities),
      title: 'America, copy-pasted',
      body: `A “Park” street (Park Avenue, Park Street…) appears in ${fmt(f.park.us_cities)} US cities. The US median rarity, ${fmt(f.park.us_median_rarity, 1)}, is the lowest of any country measured.`,
      bars: [
        { label: 'US cities with a Park street', value: f.park.us_cities / f.park.us_total * 100, display: `${Math.round(f.park.us_cities / f.park.us_total * 100)}%`, cls: 'bar-sky' },
      ],
    },
    {
      tag: 'Who we honour', cls: 'tag-violet', href: '#/concept/pasteur',
      big: `${f.people.pasteur[0]} vs ${f.people.columbus[0]}`,
      title: 'Pasteur beats Columbus',
      body: `Pasteur has streets in ${f.people.pasteur[0]} countries, Columbus in ${f.people.columbus[0]}. Only ${f.people.women} women make the global top ${f.people.total} of commemorated people.`,
      bars: [
        { label: 'Pasteur (countries)', value: f.people.pasteur[0], display: `${f.people.pasteur[0]}`, cls: 'bar-violet' },
        { label: 'Columbus', value: f.people.columbus[0], display: `${f.people.columbus[0]}`, cls: 'bar-gold' },
        { label: 'Women in top 60', value: f.people.women, display: `${f.people.women}`, cls: 'bar-coral' },
      ],
    },
    {
      tag: 'Prestige, in metres', cls: 'tag-coral', href: '#/stories/prestige-gender',
      big: `${fmt(f.prestige.founders_len)}m vs ${fmt(f.prestige.women_len)}m`,
      title: 'Founders get boulevards, women get lanes',
      body: `In Israel, streets honouring prime ministers & founders run a median ${fmt(f.prestige.founders_len)} m; streets honouring women, ${fmt(f.prestige.women_len)} m.`,
      bars: [
        { label: 'PMs & founders', value: f.prestige.founders_len, display: `${fmt(f.prestige.founders_len)} m`, cls: 'bar-sky' },
        { label: 'Commemorated women', value: f.prestige.women_len, display: `${fmt(f.prestige.women_len)} m`, cls: 'bar-coral' },
      ],
    },
    {
      tag: 'Numbered nations', cls: 'tag-green', href: '#/country/CO',
      big: `${fmt(f.numbered.colombia, 1)}%`,
      title: 'Colombia counts its streets',
      body: `${fmt(f.numbered.colombia, 1)}% of Colombian street names are numbers; in Baghdad it is ${fmt(f.numbered.baghdad, 1)}%. Its top named cliché reaches just ${fmt(f.numbered.colombia_top_pct, 1)}% of cities.`,
      bars: [
        { label: 'Colombia numbered', value: f.numbered.colombia, display: `${fmt(f.numbered.colombia, 1)}%`, cls: 'bar-green' },
        { label: 'Baghdad numbered', value: f.numbered.baghdad, display: `${fmt(f.numbered.baghdad, 1)}%`, cls: 'bar-gold' },
      ],
    },
    {
      tag: 'Names travel', cls: 'tag-gold', href: '#/name/jerusalem',
      big: fmt(f.jerusalem.cities),
      title: 'Jerusalem is a Brazilian street name',
      body: `“Jerusalem” appears in ${fmt(f.jerusalem.cities)} cities across ${f.jerusalem.countries} countries — ${fmt(f.jerusalem.brazil)} of them in Brazil.`,
      bars: [
        { label: 'In Brazil', value: f.jerusalem.brazil, display: fmt(f.jerusalem.brazil), cls: 'bar-gold' },
        { label: 'Everywhere else', value: f.jerusalem.cities - f.jerusalem.brazil, display: fmt(f.jerusalem.cities - f.jerusalem.brazil), cls: 'bar-teal' },
      ],
    },
  ] : [];

  return (
    <main>
      <div class="hero">
        <div class="wrap">
          <div class="eyebrow">{t ? `${fmt(t.countries)} countries` : '163 countries'} · one question</div>
          <h1>Every city tells you who it admires — <em>in street signs.</em></h1>
          <p class="lede">
            How original are street names, really? We measured rarity, clichés, street length and width,
            and urban form across {t ? fmt(t.cities) : '23,059'} cities — then asked who gets the boulevard,
            and who gets the lane.
          </p>
          <div class="hero-search"><SearchBox large /></div>
          <div class="hero-hints">
            <span>Try:</span>
            <a class="chip" href="#/concept/freedom">Freedom{f ? `, in ${f.freedom.countries} countries` : ''}</a>
            <a class="chip" href="#/city/TH/bangkok">Bangkok</a>
            <a class="chip" href="#/country/IT">Italy</a>
            <a class="chip" href="#/name/church">Church Road</a>
            <a class="chip" href="#/lab">Open the Lab</a>
          </div>
          <div class="stat-band" aria-label="Dataset at a glance">
            {t ? (
              <>
                <div class="stat"><div class="value num">{fmt(t.countries)}</div><div class="label">countries &amp; regions</div></div>
                <div class="stat"><div class="value num">{fmt(t.cities)}</div><div class="label">cities measured</div></div>
                <div class="stat"><div class="value num">{(t.city_streets / 1e6).toFixed(1)}M</div><div class="label">city-street incidences</div></div>
                <div class="stat"><div class="value num">{fmt(t.distinct_names)}</div><div class="label">distinct street names</div></div>
              </>
            ) : error ? (
              <div class="stat" style={{ gridColumn: '1 / -1' }}>
                <div class="label">Could not load the dataset summary. <button class="btn small" onClick={() => location.reload()}>Retry</button></div>
              </div>
            ) : (
              <div class="stat" style={{ gridColumn: '1 / -1' }}><Skeleton lines={2} /></div>
            )}
          </div>
          {summary && <WorldTeaser summary={summary} />}
        </div>
      </div>

      <section class="block">
        <div class="wrap">
          <div class="section-head">
            <div>
              <h2>Findings that open doors</h2>
              <p>Computed from the live dataset. Every card leads to a profile, a concept, or a chapter where you can dig deeper.</p>
            </div>
            <a class="btn" href="#/stories">All stories</a>
          </div>
          {!f ? <Skeleton lines={6} /> : (
            <div class="card-grid findings-grid">
              {findings.map((card) => (
                <a class="card finding" key={card.title} href={card.href}>
                  <div class={`tag ${card.cls}`}>{card.tag}</div>
                  <div class="big num">{card.big}</div>
                  <h3>{card.title}</h3>
                  <p>{card.body}</p>
                  <Bars rows={card.bars} />
                </a>
              ))}
            </div>
          )}
        </div>
      </section>

      <section class="block">
        <div class="wrap">
          <div class="section-head">
            <div>
              <h2>Chapters from the atlas</h2>
              <p>Seven short, visual essays on live data — clichés, exported names, prestige, geometry, numbers, age, and a methodological chapter on Israel/Palestine.</p>
            </div>
          </div>
          <div class="card-grid">
            {[
              ['The clichés', 'tag-gold', f ? `Church Road in ${f.church.gb[0]} of ${f.church.gb[1]} British cities, Via Roma, and the Scandinavian birch belt.` : 'Church Road, Via Roma, and the Scandinavian birch belt.', '#/stories/cliches'],
              ['Exported names', 'tag-teal', f ? `Freedom in ${f.freedom.countries} countries; Pasteur beats Columbus; Lenin still owns Belarus’s widest roads.` : 'Freedom across languages; Pasteur beats Columbus.', '#/stories/exported-names'],
              ['Prestige & gender', 'tag-violet', 'Founders get boulevards, women get lanes — measured in metres.', '#/stories/prestige-gender'],
              ['Urban geometry', 'tag-sky', 'Tiny lanes in Sicily, endless avenues in Brazil; Finland is narrow, Saudi Arabia is wide.', '#/stories/urban-geometry'],
              ['Numbered nations', 'tag-green', f ? `Colombia is ${fmt(f.numbered.colombia, 1)}% numbered streets. What does that say about planning?` : 'When streets are numbers, not names.', '#/stories/numbered-nations'],
              ['The age of cities', 'tag-coral', 'Ancient cities invent; 19th-century cities copy; new cities invent again.', '#/stories/age-of-cities'],
              ['Israel / Palestine', 'tag-gold', 'Two naming systems, one dataset — a methodological chapter on script groups and pools.', '#/stories/israel-palestine'],
            ].map(([title, cls, body, href]) => (
              <a class="card" key={title} href={href}>
                <div class={`tag ${cls}`}>Chapter</div>
                <h3>{title}</h3>
                <p>{body}</p>
              </a>
            ))}
          </div>
        </div>
      </section>

      <section class="block">
        <div class="wrap">
          <div class="section-head">
            <div>
              <h2>Try it yourself</h2>
              <p>Three questions, pre-loaded. Change anything — the URL remembers.</p>
            </div>
            <a class="btn" href="#/lab">Open the Lab</a>
          </div>
          <div class="card-grid">
            <a class="card" href="#/lab?view=scatter&x=mean_width&y=cliche_gap&logx=0&min=500">
              <div class="tag tag-gold">Question</div>
              <h3>Wide streets, generic names?</h3>
              <p>Mean width vs boulevard cliché gap, cities with 500+ streets. Brush the cloud.</p>
            </a>
            <a class="card" href="#/compare?cities=TH/bangkok,US/hoffman-estates,FR/paris,IT/rome">
              <div class="tag tag-teal">Compare</div>
              <h3>Bangkok vs a Chicago suburb</h3>
              <p>The most original big city against one of the most copy-pasted — plus Paris and Rome.</p>
            </a>
            <a class="card" href="#/cities?min=500">
              <div class="tag tag-sky">Rankings</div>
              <h3>Most original, most copy-pasted</h3>
              <p>City rankings with a 500-street floor, so small places don’t win by construction.</p>
            </a>
          </div>
          <p class="muted" style={{ marginTop: 22, fontSize: '.9rem' }}>
            Rarity is measured within each country; coverage follows OpenStreetMap; widths are Microsoft
            ML detections. <a href="#/method">How this is measured — and its limits →</a>
          </p>
        </div>
      </section>
    </main>
  );
}
