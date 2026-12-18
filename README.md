# World Street Name Rarity

Interactive cross-country dashboard, map, and street-search explorer measuring how unique or repetitive street names are across cities.

Built on **Overture Maps** (OpenStreetMap + open administrative divisions) queried directly via **DuckDB**.

## Live Site (GitHub Pages)
https://baobabprince.github.io/world-street-rarity/

## Coverage (136 Countries & Regions + NY Benchmark · 21,410 Cities: 41 Europe + Turkey + 12 Middle East + 46 Africa + South Asia + 13 South America + 21 North/Central America & Caribbean + Benchmarks)
- **Western Europe:** United Kingdom (`GB`), Ireland (`IE`), France (`FR`), Netherlands (`NL`), Belgium (`BE`), Luxembourg (`LU`), Germany (`DE`), Switzerland (`CH`), Austria (`AT`)
- **Southern Europe:** Spain (`ES`), Portugal (`PT`), Italy (`IT`), Greece (`GR`), Malta (`MT`), Cyprus (`CY`)
- **Northern Europe (Nordics & Baltics):** Denmark (`DK`), Sweden (`SE`), Norway (`NO`), Finland (`FI`), Iceland (`IS`), Estonia (`EE`), Latvia (`LV`), Lithuania (`LT`)
- **Central & Eastern Europe:** Poland (`PL`), Czechia (`CZ`), Slovakia (`SK`), Hungary (`HU`), Romania (`RO`), Bulgaria (`BG`), Ukraine (`UA`), Belarus (`BY`), Moldova (`MD`), Russia (`RU`)
- **Balkans:** Slovenia (`SI`), Croatia (`HR`), Serbia (`RS`), Bosnia & Herzegovina (`BA`), Montenegro (`ME`), North Macedonia (`MK`), Albania (`AL`), Kosovo (`XK`)
- **Turkey:** Turkey (`TR`, 407 districts with duplicate Büyükşehir province-level points excluded)
- **Middle East:** Saudi Arabia (`SA`), United Arab Emirates (`AE`), Qatar (`QA`), Bahrain (`BH`), Kuwait (`KW`), Oman (`OM`, cleaned Wilayat names), Yemen (`YE`), Jordan (`JO`, with Amman `JO-AM` unified), Lebanon (`LB`, with Beirut `LB-BA` unified), Syria (`SY`), Iraq (`IQ`, with Baghdad `IQ-BG` unified and Arabic/Kurdish unification), & Iran (`IR`, 432 cities via locality + county fallback) *(Israel, Turkey, Egypt, and Cyprus are listed in their respective sections)*
- **North Africa:** Morocco (`MA`), Algeria (`DZ`), Tunisia (`TN`), Libya (`LY`), Egypt (`EG`, with Cairo `EG-C` and Alexandria `EG-ALX` unified), & Sudan (`SD`)
- **West Africa:** Mali (`ML`), Senegal (`SN`), Gambia (`GM`), Guinea (`GN`), Sierra Leone (`SL`), Liberia (`LR`), Ivory Coast (`CI`, with Abidjan `CI-AB` unified), Burkina Faso (`BF`), Ghana (`GH`), Togo (`TG`), Benin (`BJ`), Nigeria (`NG`), & Cabo Verde (`CV`)
- **Central Africa:** Cameroon (`CM`), Equatorial Guinea (`GQ`), Gabon (`GA`), Republic of the Congo (`CG`), DR Congo (`CD`), & Angola (`AO`)
- **East Africa & Indian Ocean:** South Sudan (`SS`), Djibouti (`DJ`), Ethiopia (`ET`, with Addis Ababa `ET-AA` unified), Somalia (`SO`), Kenya (`KE`), Uganda (`UG`), Burundi (`BI`), Tanzania (`TZ`), Malawi (`MW`), Mozambique (`MZ`, with Maputo `MZ-MPM` unified), Zambia (`ZM`), Zimbabwe (`ZW`), Madagascar (`MG`), Mauritius (`MU`), Réunion (`RE`), & Mayotte (`YT`)
- **Southern Africa:** Namibia (`NA`), Botswana (`BW`), South Africa (`ZA`), Lesotho (`LS`), & Eswatini (`SZ`)
- **South Asia:** India (`IN`, 334 districts with Delhi NCT `IN-DL` unified and aggregate `Chennai Metropolitan Area` excluded)
- **North America:** United States (`US`, 50 states + DC, with NYC's 5 boroughs separated), Canada (`CA`, bilingual `en`/`fr` street-name unification), & Mexico (`MX`, with Mexico City `MX-CMX` unified)
- **Central America & Caribbean:** Belize (`BZ`), Guatemala (`GT`), Honduras (`HN`), El Salvador (`SV`), Nicaragua (`NI`), Costa Rica (`CR`), Panama (`PA`), Cuba (`CU`), Dominican Republic (`DO`), Haiti (`HT`), Puerto Rico (`PR`), Guadeloupe (`GP`), Martinique (`MQ`), Jamaica (`JM`), Trinidad & Tobago (`TT`), Bahamas (`BS`), Saint Lucia (`LC`), & Cayman Islands (`KY`)
- **South America:** Brazil (`BR`, with Distrito Federal unified into a single municipality, Brasília, matching IBGE), Argentina (`AR`), Colombia (`CO`), Peru (`PE`), Venezuela (`VE`), Chile (`CL`), Ecuador (`EC`), Bolivia (`BO`), Paraguay (`PY`), Uruguay (`UY`), Guyana (`GY`), Suriname (`SR`, with Paramaribo district unified), & French Guiana (`GF`)
- **Benchmarks:** New York State (`NY` / `US-NY` state benchmark) & Israel (`IL`, also benchmarked against official registries in [israel-street-rarity](https://github.com/baobabprince/israel-street-rarity))

*(Ten additional African sovereign states checked in Overture `2026-11-18.0` fell below the minimum ≥ 2 qualifying-city threshold (`MR`, `NE`, `TD`, `CF`, `ST`, `ER`, `RW`, `KM`, `SC` had 1 qualifying city; `GW` had 0); Western Sahara is included under `MA` in Overture Maps.)*

## Methodology
- **Standardized City Inclusion:** Municipalities/localities with population ≥ 10,000 and ≥ 20 total streets with ≥ 5 named streets (or ≥ 50 streets when population metadata is unavailable).
- **Multilingual Normalization (`config/languages.json`):** Strips road-type prefixes/suffixes across 47 languages (`Via`, `Rue de la`, `Calle de`, `ul.`, `רחוב`, `Cadde`/`Sokak`/`Bulvarı`, `شارع`/`سكة`, `خیابان`/`بلوار`, `شەقامی`, `ጎዳና`, `Barabara`/`Mtaa`, `Strada`/`Straat`, `Marg`/`Salai`/`Gali`, German fused compounds `Goethestraße` → `goethe`), folds accents/case/Turkish dotted-dotless `İ`/`ı`/Arabic-Persian `ک`/`ی`/`ۀ` orthographic, ZWNJ, bidi control, & Eastern Arabic/Persian/Devanagari digit variants while keeping clean display names, unifies Maghreb space-separated Latin+Arabic & Indian dual-script labels, preserves historical dates (`Via 20 Settembre`, `100. Yıl`, `20 Mai`, `۱۵ خرداد`), filters highway route codes (`A1`, `SS16`, `O-4`, `D100`), and tracks numbered urban grid codes separately (`numbered_pct`, e.g., `1042/1. Sokak`, `Rue 5.940`, `Rue DF-08`, `Rua 5.045`, `Gulele_08_1745`, `612-22`, `14b شارع`, `سكة 1525`, `شارع 4 جادة 3`, `۱۴ متری`).
- **Intra-City & Nested-Locality Deduplication:** Each normalized street name is counted once per city, and overlapping sub-district/borough or duplicate polygons (≥88% exact street containment inside a larger nearby locality) are automatically removed so cities like Belgrade, Zagreb, Warsaw, and Be'er Sheva are never double-counted. For New York City, the aggregate city polygon is excluded so Manhattan, Brooklyn, Queens, The Bronx, and Staten Island appear cleanly as distinct non-overlapping boroughs.
- **Metrics (Default: Square-Root `sqrt`):**
  - **Sqrt (Default):** `1 / √n` (0–100% city mean) — strong penalty for nationwide recurring street names.
  - **Normalized IDF:** `1 - log(n) / log(C)` — normalized by number of cities `C` in each country for fair cross-country comparisons.
  - **Log:** `1 / log₂(1 + n)` — gentler penalty.
- **Urban Form, Active Built-Up Area & Corrected Street Length:**
  - **Active Built-Up Urban Area (`built_area_km2`):** Computed via an equal-area 250m × 250m grid counting cells with intensive street activity (≥ 2 distinct named streets or ≥ 300m of urban roads), separating real built-up urban footprints from rural/desert municipal borders (`muni_area_km2`, `built_share_pct`).
  - **Dual-Carriageway-Corrected Street Length:** Filters to urban road classes only (`primary`, `secondary`, `tertiary`, `residential`, `unclassified`, `living_street`, `pedestrian` — excluding `service`, `footway`, `cycleway`, `track`, `motorway`, `trunk`) and applies a 0.5× correction to one-way arterial segments (`primary`/`secondary`/`tertiary`) so divided boulevards aren't double-counted.
  - **Length-Weighted Rarity & Boulevard Cliché Gap:** Compares count-weighted vs length-weighted rarity (`rarity_mean_sqrt - rarity_len_sqrt`) and street lengths across rarity tiers.
  - **Power-Law Scaling Laws:** Empirical log-log scaling fits on active built-up area (`streets ~ built_area^α`, `population ~ built_area^γ`, `streets ~ population^β`).
- **Street Length & Microsoft ML Road Width Comparison Tab (`scripts/enrich_road_width.py`):**
  - **Street Length (Overture Maps / OSM):** City median & mean dual-carriageway-corrected street lengths.
  - **Street Width (Microsoft Bing Maps ML Road Detections, ODbL-1.0):** Length-weighted mean road width, median, `p25`–`p90` quantiles, and share of wide arterials (`≥14m`) from `microsoft/RoadDetections` (`WidthMeters`), spatially joined inside active 250m urban-core cells with an automated CNN-hallucination cell filter (removing dense high-width micro-segment snow/forest artifacts such as Kajaani/Muurame while keeping clean cities untouched).
- **Anomalies & Commemoration Prestige (`scripts/build_anomalies.py` → `data/anomalies.json`):**
  - Segment-level spatial joins pairing Overture street lengths & road classes with Microsoft ML road widths in Israel, Italy, and Belarus, exposing how political/state icons command wide arterials while poets, cultural figures, and women sit systematically on shorter, narrower residential streets—alongside cross-border clichés, structural city outliers, and the CNN quality audit.
- **Universal Themes, Cross-Language Unification & Gender Balance (`scripts/enrich_themes_wikidata.py` → `data/themes.json`):**
  - Two-stage Wikidata Action API layer combining 341 curated universal concept QIDs (`config/wikidata_concepts.json`, reading `labels['mul']`, `aliases['mul']`, multilingual Wikipedia sitelinks, and guarded morphological stems) with bottom-up disambiguated entity linking of the top 250 unified entities per country (deduplicated city-set counts) across all 137 countries & regions—producing cross-language search unification, 137-country 9-theme DNA fingerprints, automatic `P21` gender balance, and an international commemorated-people leaderboard without altering existing rarity scores.

## Local Usage
```bash
pip install -r requirements.txt
python scripts/build_data.py --countries IT
python scripts/build_data.py
python scripts/enrich_road_width.py --workers 4
python scripts/build_anomalies.py
python scripts/enrich_themes_wikidata.py
pytest
```
