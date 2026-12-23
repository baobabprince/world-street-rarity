/** Macro-regions + historical eras, preserved from the old site
 *  (assets/core.js MACRO_REGIONS / HISTORICAL_ERAS). The index builder
 *  stamps each city/country with its macro-region id. */

export interface MacroRegion { id: string; name: string; color: string; codes: string[] }

export const MACRO_REGIONS: MacroRegion[] = [
  { id: 'west', name: 'Western Europe', color: '#3b82f6', codes: ['GB', 'IE', 'FR', 'NL', 'BE', 'LU', 'DE', 'CH', 'AT', 'LI', 'MC', 'JE', 'GG', 'IM'] },
  { id: 'south', name: 'Southern Europe', color: '#10b981', codes: ['ES', 'PT', 'IT', 'GR', 'MT', 'CY', 'AD', 'SM', 'VA', 'GI'] },
  { id: 'north', name: 'Northern Europe', color: '#38bdf8', codes: ['DK', 'SE', 'NO', 'FI', 'IS', 'EE', 'LV', 'LT', 'FO', 'GL', 'AX', 'SJ'] },
  { id: 'east', name: 'Central & Eastern Europe', color: '#f59e0b', codes: ['PL', 'CZ', 'SK', 'HU', 'RO', 'BG', 'UA', 'BY', 'MD', 'RU'] },
  { id: 'balkans', name: 'Balkans', color: '#f97316', codes: ['SI', 'HR', 'RS', 'BA', 'ME', 'MK', 'AL', 'XK'] },
  { id: 'tr', name: 'Turkey', color: '#e11d48', codes: ['TR'] },
  { id: 'middleeast', name: 'Middle East', color: '#ec4899', codes: ['IL', 'SA', 'AE', 'QA', 'BH', 'KW', 'OM', 'YE', 'JO', 'LB', 'SY', 'IQ', 'IR', 'PS'] },
  { id: 'northaf', name: 'North Africa', color: '#d97706', codes: ['MA', 'DZ', 'TN', 'LY', 'EG', 'SD'] },
  { id: 'westaf', name: 'West Africa', color: '#eab308', codes: ['ML', 'SN', 'GM', 'GN', 'SL', 'LR', 'CI', 'BF', 'GH', 'TG', 'BJ', 'NG', 'CV', 'MR', 'NE', 'GW'] },
  { id: 'centaf', name: 'Central Africa', color: '#14b8a6', codes: ['CM', 'GQ', 'GA', 'CG', 'CD', 'AO', 'TD', 'CF', 'ST'] },
  { id: 'eastaf', name: 'East Africa & Indian Ocean', color: '#22c55e', codes: ['SS', 'DJ', 'ET', 'SO', 'KE', 'UG', 'BI', 'TZ', 'MW', 'MZ', 'ZM', 'ZW', 'MG', 'MU', 'RE', 'YT', 'ER', 'RW', 'KM', 'SC'] },
  { id: 'southaf', name: 'Southern Africa', color: '#8b5cf6', codes: ['NA', 'BW', 'ZA', 'LS', 'SZ', 'SH'] },
  { id: 'southasia', name: 'South Asia', color: '#ea580c', codes: ['IN', 'PK', 'BD', 'NP', 'LK', 'BT', 'MV'] },
  { id: 'seasia', name: 'Southeast Asia', color: '#0ea5e9', codes: ['ID', 'TH', 'VN', 'PH', 'MY', 'SG', 'MM', 'KH', 'LA', 'BN', 'TL', 'CX', 'CC'] },
  { id: 'eastasia', name: 'East Asia', color: '#e11d48', codes: ['CN', 'JP', 'KR', 'TW', 'HK', 'MO', 'KP'] },
  { id: 'caucasus', name: 'South Caucasus', color: '#f43f5e', codes: ['GE', 'AM', 'AZ'] },
  { id: 'centasia', name: 'Central Asia', color: '#d946ef', codes: ['KZ', 'UZ', 'KG', 'TJ', 'TM', 'AF', 'MN'] },
  { id: 'oceania', name: 'Oceania', color: '#0284c7', codes: ['AU', 'NZ', 'PG', 'FJ', 'NC', 'PF', 'VU', 'KI', 'MH', 'SB', 'WS', 'TO', 'FM', 'PW', 'TV', 'GU', 'AS', 'MP', 'CK', 'NF', 'NU', 'PN'] },
  { id: 'southam', name: 'South America', color: '#16a34a', codes: ['BR', 'AR', 'CO', 'PE', 'VE', 'CL', 'EC', 'BO', 'PY', 'UY', 'GY', 'SR', 'GF', 'FK'] },
  { id: 'northam', name: 'North America', color: '#6366f1', codes: ['US', 'CA', 'MX', 'BM', 'PM'] },
  { id: 'centam', name: 'Central America & Caribbean', color: '#06b6d4', codes: ['BZ', 'GT', 'HN', 'SV', 'NI', 'CR', 'PA', 'CU', 'DO', 'HT', 'PR', 'GP', 'MQ', 'JM', 'TT', 'BS', 'LC', 'KY', 'BB', 'AG', 'GD', 'DM', 'KN', 'VC', 'AW', 'CW', 'SX', 'VI', 'VG', 'TC', 'AI', 'BL', 'BQ', 'MF', 'MS'] },
];

export const regionById = (id: string | null | undefined): MacroRegion | null =>
  MACRO_REGIONS.find((m) => m.id === id) ?? null;

export interface Era { id: string; label: string; short: string; test: (y: number) => boolean }

export const HISTORICAL_ERAS: Era[] = [
  { id: 'antiquity', label: 'Antiquity (<500)', short: '<500', test: (y) => y < 500 },
  { id: 'early_med', label: 'Early Medieval (500–999)', short: '500–999', test: (y) => y >= 500 && y < 1000 },
  { id: 'medieval', label: 'Medieval (1000–1499)', short: '1000–1499', test: (y) => y >= 1000 && y < 1500 },
  { id: 'early_mod', label: 'Early Modern (1500–1799)', short: '1500–1799', test: (y) => y >= 1500 && y < 1800 },
  { id: 'industrial', label: '19th c. (1800–1899)', short: '1800–1899', test: (y) => y >= 1800 && y < 1900 },
  { id: 'modern', label: 'Modern (1900+)', short: '1900+', test: (y) => y >= 1900 },
];

export const eraOfYear = (y: number | null | undefined): Era | null =>
  y == null || Number.isNaN(y) ? null : HISTORICAL_ERAS.find((e) => e.test(y)) ?? null;

export const fmtYear = (y: number | null | undefined): string =>
  y == null || Number.isNaN(y) ? 'No data' : y < 0 ? `${Math.abs(y)} BCE` : String(y);
