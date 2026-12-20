# World Street Name Rarity

Interactive cross-country dashboard, map, and street-search explorer measuring how unique or repetitive street names are across cities.

Built on **Overture Maps** (OpenStreetMap + open administrative divisions) queried directly via **DuckDB**.

## Live Site (GitHub Pages)
https://baobabprince.github.io/world-street-rarity/

## Coverage (162 Countries & Regions + NY & SG Benchmarks · 23,041 Cities: 41 Europe + Turkey + 3 South Caucasus + 7 Central Asia + 12 Middle East + 46 Africa + South Asia + 9 Southeast Asia + 7 Oceania + 13 South America + 21 North/Central America & Caribbean + Benchmarks)
- **Western Europe:** United Kingdom (`GB`), Ireland (`IE`), France (`FR`), Netherlands (`NL`), Belgium (`BE`), Luxembourg (`LU`), Germany (`DE`), Switzerland (`CH`), Austria (`AT`)
- **Southern Europe:** Spain (`ES`), Portugal (`PT`), Italy (`IT`), Greece (`GR`), Malta (`MT`), Cyprus (`CY`)
- **Northern Europe (Nordics & Baltics):** Denmark (`DK`), Sweden (`SE`), Norway (`NO`), Finland (`FI`), Iceland (`IS`), Estonia (`EE`), Latvia (`LV`), Lithuania (`LT`)
- **Central & Eastern Europe:** Poland (`PL`), Czechia (`CZ`), Slovakia (`SK`), Hungary (`HU`), Romania (`RO`), Bulgaria (`BG`), Ukraine (`UA`), Belarus (`BY`), Moldova (`MD`), Russia (`RU`)
- **Balkans:** Slovenia (`SI`), Croatia (`HR`), Serbia (`RS`), Bosnia & Herzegovina (`BA`), Montenegro (`ME`), North Macedonia (`MK`), Albania (`AL`), Kosovo (`XK`)
- **Turkey:** Turkey (`TR`, 407 districts with duplicate Büyükşehir province-level points excluded)
- **South Caucasus:** Georgia (`GE`), Armenia (`AM`), & Azerbaijan (`AZ`, with Baku unified via `division_id` fallback and nested Badamdar dropped)
- **Central Asia:** Kazakhstan (`KZ`), Uzbekistan (`UZ`), Kyrgyzstan (`KG`), Tajikistan (`TJ`), Turkmenistan (`TM`), Afghanistan (`AF`), & Mongolia (`MN`)
- **Middle East:** Saudi Arabia (`SA`), United Arab Emirates (`AE`), Qatar (`QA`), Bahrain (`BH`), Kuwait (`KW`), Oman (`OM`, cleaned Wilayat names), Yemen (`YE`), Jordan (`JO`, with Amman `JO-AM` unified), Lebanon (`LB`, with Beirut `LB-BA` unified), Syria (`SY`), Iraq (`IQ`, with Baghdad `IQ-BG` unified and Arabic/Kurdish unification), & Iran (`IR`, 432 cities via locality + county fallback) *(Israel, Turkey, Egypt, and Cyprus are listed in their respective sections)*
- **North Africa:** Morocco (`MA`), Algeria (`DZ`), Tunisia (`TN`), Libya (`LY`), Egypt (`EG`, with Cairo `EG-C` and Alexandria `EG-ALX` unified), & Sudan (`SD`)
- **West Africa:** Mali (`ML`), Senegal (`SN`), Gambia (`GM`), Guinea (`GN`), Sierra Leone (`SL`), Liberia (`LR`), Ivory Coast (`CI`, with Abidjan `CI-AB` unified), Burkina Faso (`BF`), Ghana (`GH`), Togo (`TG`), Benin (`BJ`), Nigeria (`NG`), & Cabo Verde (`CV`)
- **Central Africa:** Cameroon (`CM`), Equatorial Guinea (`GQ`), Gabon (`GA`), Republic of the Congo (`CG`), DR Congo (`CD`), & Angola (`AO`)
- **East Africa & Indian Ocean:** South Sudan (`SS`), Djibouti (`DJ`), Ethiopia (`ET`, with Addis Ababa `ET-AA` unified), Somalia (`SO`), Kenya (`KE`), Uganda (`UG`), Burundi (`BI`), Tanzania (`TZ`), Malawi (`MW`), Mozambique (`MZ`, with Maputo `MZ-MPM` unified), Zambia (`ZM`), Zimbabwe (`ZW`), Madagascar (`MG`), Mauritius (`MU`), Réunion (`RE`), & Mayotte (`YT`)
- **Southern Africa:** Namibia (`NA`), Botswana (`BW`), South Africa (`ZA`), Lesotho (`LS`), & Eswatini (`SZ`)
- **South Asia:** India (`IN`, 334 districts with Delhi NCT `IN-DL` unified and aggregate `Chennai Metropolitan Area` excluded)
- **Southeast Asia:** Indonesia (`ID`, 235 cities), Thailand (`TH`, 95 cities), Vietnam (`VN`, 133 cities with 6 unified municipalities), Philippines (`PH`, 378 cities with 24 nested localities dropped), Malaysia (`MY`, 99 cities), Myanmar (`MM`, 38 cities with 2 nested localities dropped), Cambodia (`KH`), Laos (`LA`), & Brunei (`BN`) *(Singapore `SG` is included under Benchmarks)*
- **Oceania:** Australia (`AU`, 138 cities with 62 nested/overlapping localities dropped), New Zealand (`NZ`, 59 cities with 3,107 English–Māori equivalence clusters), Papua New Guinea (`PG`), Fiji (`FJ`), New Caledonia (`NC`), French Polynesia (`PF`), & Vanuatu (`VU`)
- **North America:** United States (`US`, 50 states + DC, with NYC's 5 boroughs separated), Canada (`CA`, bilingual `en`/`fr` street-name unification), & Mexico (`MX`, with Mexico City `MX-CMX` unified)
- **Central America & Caribbean:** Belize (`BZ`), Guatemala (`GT`), Honduras (`HN`), El Salvador (`SV`), Nicaragua (`NI`), Costa Rica (`CR`), Panama (`PA`), Cuba (`CU`), Dominican Republic (`DO`), Haiti (`HT`), Puerto Rico (`PR`), Guadeloupe (`GP`), Martinique (`MQ`), Jamaica (`JM`), Trinidad & Tobago (`TT`), Bahamas (`BS`), Saint Lucia (`LC`), & Cayman Islands (`KY`)
- **South America:** Brazil (`BR`, with Distrito Federal unified into a single municipality, Brasília, matching IBGE), Argentina (`AR`), Colombia (`CO`), Peru (`PE`), Venezuela (`VE`), Chile (`CL`), Ecuador (`EC`), Bolivia (`BO`), Paraguay (`PY`), Uruguay (`UY`), Guyana (`GY`), Suriname (`SR`, with Paramaribo district unified), & French Guiana (`GF`)
- **Benchmarks:** New York State (`NY` / `US-NY` state benchmark), Singapore (`SG` single-city benchmark, excluded from cross-country cliché & universal-concept rankings), & Israel (`IL`, also benchmarked against official registries in [israel-street-rarity](https://github.com/baobabprince/israel-street-rarity))

*(Sub-threshold exclusions checked in Overture `2026-11-18.0`: ten African states fell below ≥ 2 qualifying cities — `MR`, `NE`, `TD`, `CF`, `ST`, `ER`, `RW`, `KM`, `SC` had 1 qualifying city and `GW` had 0; Western Sahara is included under `MA`. In Southeast Asia, Timor-Leste (`TL`) had only 1 qualifying city (`Dili`, 102 streets). Small Pacific island states/territories (`KI`, `MH`, `SB`, `WS`, `TO`, `FM`, `PW`, `NR`, `TV`, `GU`, `AS`, `MP`, `CK`, `WF`) fell below the ≥ 2 qualifying-city threshold. In Australia, Overture `2026-11-18.0` provides metro-scale `locality` polygons for Melbourne, Sydney, Brisbane, and Adelaide, while several regional/western centers (`Perth`, `Geelong`, `Bendigo`, `Maitland`, `Mackay`, `Bunbury`, `Wagga Wagga`, `Nowra`, `Albany`) map to smaller central-business-district `locality` polygons.)*

## Methodology
- **Standardized City Inclusion:** Municipalities/localities with population ≥ 10,000 and ≥ 20 total streets with ≥ 5 named streets (or ≥ 50 streets when population metadata is unavailable).
- **Multilingual Normalization (`config/languages.json`):** Strips road-type prefixes/suffixes across 67 language configs (`Via`, `Rue de la`, `Calle de`, `ul.`, `רחוב`, `Cadde`/`Sokak`/`Bulvarı`, `شارع`/`سكة`, `خیابان`/`بلوار`/`سرک`, `شەقامی`, `ጎዳና`, `Barabara`/`Mtaa`, `Strada`/`Straat`, `Marg`/`Salai`/`Gali`, `Jalan`/`Lorong`, `Đường`/`Ngõ`, `ถนน`/`ซอย`, `ផ្លូវ`, `လမ်း`, `көшесі`/`даңғылы`, `გამზირი`/`ქუჩა`, `փողոց`, `prospekti`, `Te Ara`, `Servitude`, German fused compounds `Goethestraße` → `goethe`, Thai/Lao/Khmer fused prefixes, Burmese fused suffixes), folds accents/case/Turkish `İ`/`ı`/Arabic-Persian `ک`/`ی`/`ۀ`/Vietnamese-only `đ`/`Đ`→`d` (keeping Serbian `Đ`→`dj` distinct)/extended Cyrillic & Azeri (`Ә`, `Қ`, `Ғ`, `Ө`, `Ү`, `Ҳ`, `ə`)/ZWNJ/`\u200b`/bidi controls & Eastern Arabic/Persian/Devanagari/SEA digit variants while preserving Indic/Thai/Lao/Myanmar/Khmer combining marks and clean display names, preserves Vietnamese `Ngô` hero surnames vs `Ngõ` alleys and Malay `Bunga Raya`, preserves historical dates (`Via 20 Settembre`, `100. Yıl`, `20 Mai`, `۱۵ خرداد`, `30/4`, `2/9`), filters highway route codes (`A1`, `SS16`, `O-4`, `D100`, `QL1`, `SH 1`, `Route Territoriale 1`), and tracks numbered urban grid codes separately (`numbered_pct`, e.g., `1042/1. Sokak`, `Rue 5.940`, `ถนนเทศบาล 1`, `ផ្លូវ 271`, `Lorong 5`, `Đường số 5`, `سرک 3`, `14b شارع`, `سكة 1525`).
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
  - Two-stage Wikidata Action API layer combining 391 curated universal concept QIDs (`config/wikidata_concepts.json`, reading `labels['mul']`, `aliases['mul']`, multilingual Wikipedia sitelinks, and guarded morphological stems) with bottom-up disambiguated entity linking of the top 250 unified entities per country (deduplicated city-set counts) across all 164 countries & regions (`162` non-benchmark + `NY` & `SG` benchmarks)—producing cross-language search unification, 164-country 9-theme DNA fingerprints, automatic `P21` gender balance, and an international commemorated-people leaderboard without altering existing rarity scores.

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
