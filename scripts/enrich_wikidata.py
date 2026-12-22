#!/usr/bin/env python3
"""Enrich World Street Rarity cities with historical founding / earliest-record years from Wikidata.

Multi-stage pipeline:
1. Direct Overture division QID lookup (`.cache/wikidata_qids.json`).
2. Locality-in-polygon QID fallback via `.cache/city_polygons_{release}_v1.parquet` for
   `county_spatial` / `localadmin_spatial` / `region_spatial` and reorganized municipalities.
3. Rich Wikidata API batch fetch (`P571`, `P1249`, `P36`, `P1365`, `P131`, `P625`) with 1-hop
   capital (`P36`) / predecessor (`P1365`) / municipality (`P131`) resolution to replace modern
   municipal-merger dates (`>= 1965`) with true historical settlement ages.
4. Coordinate-verified (`<= 10 km`) Wikipedia batched exact-title + geosearch fallback for
   remaining undated cities.

Injects `founded_year` & `founded_type` into `data/countries/*.json` and country/global stats
into `data/summary.json`.
"""
from __future__ import annotations

import argparse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
import json
import math
from pathlib import Path
import random
import re
import sys
import threading
import time
from typing import Any

import duckdb
import pandas as pd
import requests

SCRIPT_DIR = Path(__file__).resolve().parent
ROOT = SCRIPT_DIR.parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from enrich_road_width import fetch_city_polygons  # noqa: E402
from normalize import fold_for_key  # noqa: E402

CACHE_DIR = ROOT / ".cache"
DATA_DIR = ROOT / "data"
CONFIG_PATH = ROOT / "config" / "countries.json"
CONCEPTS_CFG_PATH = ROOT / "config" / "wikidata_concepts.json"

QID_CACHE = CACHE_DIR / "wikidata_qids.json"
LOCALITY_QID_CACHE = CACHE_DIR / "wikidata_locality_qids.json"
GEOSEARCH_QID_CACHE = CACHE_DIR / "wikidata_geosearch_qids.json"
FOUNDED_CACHE = CACHE_DIR / "wikidata_founded.json"
FOUNDED_V2_CACHE = CACHE_DIR / "wikidata_founded_v2.json"

USER_AGENT = (
    "WorldStreetRarity/1.0 "
    "(https://github.com/baobabprince/world-street-rarity; world-street-rarity@example.org)"
)
WIKIDATA_API = "https://www.wikidata.org/w/api.php"
WIKIDATA_LANGS = (
    "en|pt|es|fr|de|it|nl|da|sv|nb|no|sl|bg|el|sr|hr|bs|pl|ro|cs|sk|hu|fi|et|lv|lt|uk|ru|he|sq|ca|gl|eu|is|ga|cy|mt|"
    "tr|ar|af|sw|mg|so|am|hi|fa|id|ms|vi|th|tl|km|my|lo|kk|uz|ky|tg|tk|mn|ps|ka|hy|az|mi|"
    "zh|ja|ko|ur|bn|ne|si|ta|dv|dz|fo|kl|pap"
)
WIKIDATA_LANG_LIST = tuple(WIKIDATA_LANGS.split("|"))

# Countries whose Overture `locality` divisions are often administrative municipalities/parishes
ADMIN_LOCALITY_COUNTRIES = {"RS", "BA", "PT", "CY", "XK"}
# Administrative division P31 classes whose post-1965 P571 is statutory municipal reform/incorporation
ADMIN_REFORM_P31 = {
    "Q17268368",  # Bosnia city/municipality
    "Q102104752", # municipality of Bosnia and Herzegovina
    "Q29414133",  # municipality of Cyprus
    "Q16739079",  # municipality of Cyprus (Republic)
    "Q1349648",   # municipality of Greece (Kallikratis)
    "Q2177636",   # municipality of Denmark
    "Q127448",    # municipality of Sweden
    "Q1131296",   # freguesia of Portugal
    "Q1147395",   # district of Turkey
    "Q191093",    # district municipality of South Africa
    "Q1530824",   # metropolitan municipality of South Africa
    "Q1149652",   # district of India
    "Q137535",    # county of Iran
    "Q101057139", # county of Iran (Torqabeh and Shandiz)
    "Q35174583",  # district of Jordan
    "Q867606",    # governorate of Bahrain
    "Q3191695",   # regency of Indonesia
    "Q3199141",   # city of Indonesia (kota)
    "Q687188",    # ward of Vietnam (2025 admin reform)
    "Q2112349",   # district-level town of Vietnam
    "Q3249005",   # provincial city of Vietnam
    "Q18670606",  # tehsil of Pakistan
    "Q152732",    # district of Bangladesh (1984 admin reform)
    "Q1230110",   # district of Sri Lanka (1978/1984 admin reform)
    "Q3492039",   # municipality of Nepal (2014 municipal reform)
    "Q748149",    # prefecture-level city of China (statutory elevation)
    "Q29045252",  # city of South Korea (statutory elevation)
    "Q482821",    # metropolitan city of South Korea (statutory elevation)
}

_TIME_RE = re.compile(r"^([+-])(\d{1,5})-")
_PARENS_SUFFIX_RE = re.compile(r"\s*\([^)]*\)\s*$")
_COMMA_QUALIFIER_RE = re.compile(r",\s+[^,]+$")

_ADMIN_PREFIXES = (
    "city of ",
    "london borough of ",
    "royal borough of ",
    "metropolitan borough of ",
    "county borough of ",
    "borough of ",
    "municipality of ",
    "commune of ",
    "comune di ",
    "ville de ",
    "municipio de ",
    "municipality ",
    "concelho de ",
    "commune de ",
    "commune d'",
    "préfecture de ",
    "département de ",
    "cercle de ",
    "wilaya de ",
    "wilaya d'",
    "délégation de ",
    "município de ",
    "markaz ",
    "kism ",
    "qism ",
    "قسم ",
    "مركز ",
    "بلدية ",
    "ولاية ",
    "معتمدية ",
    "governorate of ",
    "emirate of ",
    "wilayat ",
    "province of ",
    "county of ",
    "محافظة ",
    "قضاء ",
    "لواء ",
    "إمارة ",
    "امارة ",
    "ولاية ",
    "شهرستان ",
    "بخش ",
    "mesto ",
    "grad ",
    "opština ",
    "opstina ",
    "občina ",
    "obcina ",
    "δήμος ",
    "δημος ",
    "община ",
    "город ",
    "місто ",
    "kota ",
    "kabupaten ",
    "kecamatan ",
    "amphoe ",
    "daerah ",
    "mukim ",
    "thành phố ",
    "phường ",
    "xã ",
)

_ADMIN_SUFFIXES = (
    ", city of",
    ", d.c.",
    " municipality",
    " regional municipality",
    " district municipality",
    " local municipality",
    " metropolitan municipality",
    " unitary authority",
    " metropolitan borough",
    " london borough",
    " county borough",
    " borough",
    " sub-county",
    " governorate",
    " district",
    " county",
    " commune",
    " kommune",
    " kommun",
    " stad",
    " city",
    " občina",
    " opština",
    " municipal council",
    " merkez",
    " belediyesi",
    " ilçesi",
    " wilaya",
    " cercle",
    " préfecture",
    " département",
    " municipal corporation",
    " tehsil",
    " taluka",
    " emirate",
    " qasabah district",
    " qasabah",
    " sub-district",
    " subdistrict",
    " central subdistrict",
    " central district",
    " province",
    " section",
    " central section",
    " shahri",
    " tumani",
    " city municipality",
    " town municipality",
    " township",
    " shire",
    " regional council",
    " district council",
    " area council",
    " administrative post",
    " local board area",
    " local board",
    " prefecture",
    " special ward",
    "-si",
    "-gun",
    "-gu",
    " zila",
    " upazila",
    " city corporation",
    " metropolitan city",
    " sub-metropolitan city",
    " rural municipality",
    " city tehsil",
    " city taluka",
    "市",
    "区",
    "區",
    "縣",
    "县",
)

_WIKI_LANG_MAP = {
    "nb": "no",
    "nn": "no",
    "pt_br": "pt",
    "es_latam": "es",
    "en_us": "en",
    "en_in": "en",
    "en_au": "en",
    "en_pk": "en",
    "en_bd": "en",
}


class _PoliteHttpClient:
    """Thread-safe requests wrapper with shared pacing and retry on 429/5xx."""

    def __init__(self, min_interval: float = 0.06) -> None:
        self.min_interval = min_interval
        self._lock = threading.Lock()
        self._last_req = 0.0
        self._local = threading.local()

    def _session(self) -> requests.Session:
        sess = getattr(self._local, "sess", None)
        if sess is None:
            sess = requests.Session()
            sess.headers.update({"User-Agent": USER_AGENT})
            self._local.sess = sess
        return sess

    def get_json(self, url: str, params: dict[str, Any], timeout: int = 25) -> dict[str, Any]:
        for attempt in range(5):
            with self._lock:
                now = time.monotonic()
                wait = self.min_interval - (now - self._last_req)
                if wait > 0:
                    time.sleep(wait)
                self._last_req = time.monotonic()
            try:
                resp = self._session().get(url, params=params, timeout=timeout)
                if resp.status_code == 429:
                    ra = float(resp.headers.get("Retry-After", 2.0 + attempt * 2.0))
                    time.sleep(min(20.0, ra + random.uniform(0.2, 0.7)))
                    continue
                if resp.status_code >= 500:
                    time.sleep(1.2 * (attempt + 1))
                    continue
                if resp.status_code == 404:
                    return {}
                resp.raise_for_status()
                return resp.json()
            except (requests.RequestException, ValueError):
                time.sleep(1.2 * (attempt + 1) + random.uniform(0.0, 0.4))
        return {}


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance in kilometers between two WGS84 points."""
    r = 6371.0088
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlmb = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2.0) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlmb / 2.0) ** 2
    return 2.0 * r * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))


def _parse_wikidata_year(claim_list: list[dict[str, Any]]) -> int | None:
    years: list[int] = []
    for cl in claim_list:
        mainsnak = cl.get("mainsnak") or {}
        dv = mainsnak.get("datavalue") or {}
        if dv.get("type") != "time":
            continue
        tval = (dv.get("value") or {}).get("time", "")
        m = _TIME_RE.match(tval)
        if not m:
            continue
        sign, ystr = m.group(1), m.group(2)
        yr = int(ystr)
        if sign == "-":
            yr = -yr
        if -10000 <= yr <= 2026 and yr != 0:
            years.append(yr)
    return min(years) if years else None


def _claims_entity_ids(claims: dict[str, Any], prop: str, limit: int = 5) -> list[str]:
    out: list[str] = []
    for cl in claims.get(prop, []) or []:
        dv = (cl.get("mainsnak") or {}).get("datavalue") or {}
        if dv.get("type") == "wikibase-entityid":
            qid = (dv.get("value") or {}).get("id")
            if qid and qid not in out:
                out.append(qid)
                if len(out) >= limit:
                    break
    return out


def _extract_entity_claims(ent: dict[str, Any]) -> dict[str, Any]:
    """Extract slim historical date, capital/predecessor links, labels, and coords from a Wikidata entity."""
    claims = ent.get("claims") or {}
    y_inc = _parse_wikidata_year(claims.get("P571", []))
    y_rec = _parse_wikidata_year(claims.get("P1249", []))
    p36 = _claims_entity_ids(claims, "P36", limit=3)
    p1365 = _claims_entity_ids(claims, "P1365", limit=5)
    p131 = _claims_entity_ids(claims, "P131", limit=3)
    p31 = _claims_entity_ids(claims, "P31", limit=6)

    labels_raw = ent.get("labels") or {}
    label_en = ((labels_raw.get("en") or {}).get("value") or "").strip()
    labels: list[str] = []
    for lg in WIKIDATA_LANG_LIST:
        v = labels_raw.get(lg)
        val = (v.get("value") or "").strip() if isinstance(v, dict) else ""
        if val and val not in labels:
            labels.append(val)

    lat: float | None = None
    lon: float | None = None
    for cl in claims.get("P625", []) or []:
        dv = (cl.get("mainsnak") or {}).get("datavalue") or {}
        if dv.get("type") == "globecoordinate":
            val = dv.get("value") or {}
            if val.get("latitude") is not None and val.get("longitude") is not None:
                lat = float(val["latitude"])
                lon = float(val["longitude"])
                break

    return {
        "y_inc": y_inc,
        "y_rec": y_rec,
        "p36": p36,
        "p1365": p1365,
        "p131": p131,
        "p31": p31,
        "label_en": label_en,
        "labels": labels[:12],
        "lat": lat,
        "lon": lon,
    }


def _clean_city_name_candidates(name: str, local_name: str | None = None, cc: str = "") -> list[str]:
    """Generate clean settlement title variants by stripping municipal/administrative wrappers."""
    seeds: list[str] = []
    for raw in (name, local_name):
        if not raw or not isinstance(raw, str):
            continue
        s = re.sub(r"\s+", " ", raw.strip())
        if not s:
            continue
        seeds.append(s)
        if " / " in s:
            for part in s.split(" / "):
                p = part.strip()
                if p:
                    seeds.append(p)

    cands: list[str] = []

    def _add(val: str) -> None:
        v = re.sub(r"\s+", " ", val).strip(" ,;-")
        if v and len(v) >= 2 and v not in cands:
            cands.append(v)

    for s in seeds:
        # Strip trailing parentheticals
        base = _PARENS_SUFFIX_RE.sub("", s).strip()
        for form in (s, base):
            _add(form)

        cur = base
        for _ in range(2):
            low = cur.lower()
            changed = False
            for pref in _ADMIN_PREFIXES:
                if low.startswith(pref) and len(cur) > len(pref) + 1:
                    cur = cur[len(pref):].strip()
                    changed = True
                    break
            low = cur.lower()
            for suf in _ADMIN_SUFFIXES:
                if low.endswith(suf) and len(cur) > len(suf) + 1:
                    stem = cur[: -len(suf)].strip()
                    # Handle Swedish/Danish genitive -s (e.g. "Stockholms kommun" -> "Stockholm",
                    # "Göteborgs Stad" -> "Göteborg") while keeping natural -s names like "Borås"
                    if suf in (" kommun", " stad") and stem.lower().endswith("s") and len(stem) >= 4:
                        _add(stem[:-1])
                    cur = stem
                    changed = True
                    break
            if changed:
                _add(cur)
            else:
                break

        # Greek municipality titles are often genitive ("Δήμος Αθηναίων", "Δήμος Πατρέων")
        if cur != base:
            _add(cur)

        # Compound names like "Cascais e Estoril", "Almada, Cova da Piedade, Pragal e Cacilhas",
        # or "Bournemouth, Christchurch and Poole"
        if "," in cur:
            _add(cur.split(",", 1)[0])
        if cc == "PT" or " e " in cur:
            head = re.split(r"\s+e\s+|,", cur, maxsplit=1)[0].strip()
            if len(head) >= 3:
                _add(head)
        if cc == "CO" and cur.lower().endswith(" de indias"):
            _add(cur[: -len(" de indias")].strip())

    # Add stripped form first when original had an obvious admin wrapper so exact Wikipedia lookups
    # check "Stockholm" / "Edinburgh" / "Bogotá" / "Cascais" before "Stockholm Municipality"
    if len(cands) > 1:
        low0 = cands[0].lower()
        wrapped_first = any(low0.endswith(s) for s in _ADMIN_SUFFIXES) or any(
            low0.startswith(p) for p in _ADMIN_PREFIXES
        )
        if wrapped_first:
            cands = [*cands[1:], cands[0]]
    return cands[:8]


def _is_merger_entity(ent: dict[str, Any] | None, y_inc: int | None) -> bool:
    """Return True when an entity's >=1965 inception year reflects a municipal reform/merger."""
    if not ent or y_inc is None or y_inc < 1965:
        return False
    return bool(ent.get("p1365")) or bool(set(ent.get("p31") or []) & ADMIN_REFORM_P31)


def _resolve_best_founded_year(
    primary_qid: str | None,
    extra_qids: list[str],
    ent_map: dict[str, dict[str, Any]],
    city_name_cands: list[str],
) -> tuple[int | None, str | None]:
    """Resolve the best historical founding/earliest-record year, avoiding municipal-merger dates."""
    folded_cands = {fold_for_key(c) for c in city_name_cands if c}
    folded_cands.discard("")

    cand_qids: list[str] = []
    seen: set[str] = set()

    def _push(qid: str | None) -> None:
        if qid and qid not in seen:
            seen.add(qid)
            cand_qids.append(qid)

    _push(primary_qid)
    for eq in extra_qids:
        _push(eq)

    # Expand 1-hop P36 (capital) and P1365 (replaces) from primary & extra QIDs
    initial_qids = list(cand_qids)
    for qid in initial_qids:
        ent = ent_map.get(qid)
        if not ent:
            continue
        for pq in ent.get("p36") or []:
            _push(pq)
        for pq in ent.get("p1365") or []:
            _push(pq)
            # Also allow capital of predecessor administrative entity
            pent = ent_map.get(pq)
            if pent:
                for ppq in pent.get("p36") or []:
                    _push(ppq)

        # For modern merged parishes/divisions (e.g. Portugal's 2013 União das Freguesias),
        # check P131 (parent municipality) ONLY when its label matches a cleaned city name candidate.
        y_inc = ent.get("y_inc")
        if y_inc is not None and y_inc >= 1965 and (ent.get("p1365") or []):
            for pq in ent.get("p131") or []:
                pent = ent_map.get(pq)
                if not pent:
                    continue
                plabels = [pent.get("label_en") or "", *(pent.get("labels") or [])]
                if any(fold_for_key(lb) in folded_cands for lb in plabels if lb):
                    _push(pq)

    non_merger_dates: list[tuple[int, str]] = []
    primary_has_merger = False

    for idx, qid in enumerate(cand_qids):
        ent = ent_map.get(qid)
        if not ent:
            continue
        y_inc = ent.get("y_inc")
        y_rec = ent.get("y_rec")

        if y_inc is not None:
            is_merger = _is_merger_entity(ent, y_inc)
            if idx == 0 and is_merger:
                primary_has_merger = True
            if not is_merger:
                non_merger_dates.append((y_inc, "founded"))

        if y_rec is not None:
            non_merger_dates.append((y_rec, "earliest_record"))

    if non_merger_dates:
        # Earliest year wins; on ties, prefer "earliest_record" over "founded" when P1249 <= P571
        best_yr = min(yr for yr, _ in non_merger_dates)
        types_at_min = {ft for yr, ft in non_merger_dates if yr == best_yr}
        best_type = "earliest_record" if "earliest_record" in types_at_min else "founded"
        return best_yr, best_type

    if primary_has_merger:
        return None, None

    if primary_qid and primary_qid in ent_map:
        y_inc = ent_map[primary_qid].get("y_inc")
        if y_inc is not None:
            return y_inc, "founded"

    return None, None


def fetch_overture_qids(release: str, needed_ids: set[str], countries: list[str]) -> dict[str, str | None]:
    """Fetch direct Overture `wikidata` QIDs for city division IDs, caching results."""
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cached: dict[str, str | None] = {}
    if QID_CACHE.exists():
        cached = json.loads(QID_CACHE.read_text(encoding="utf-8"))

    missing = needed_ids - set(cached.keys())
    if not missing:
        print(f"Stage A: All {len(needed_ids):,} city division IDs checked in {QID_CACHE.name}.", flush=True)
        return cached

    from overture_fast import local_division_cache_paths
    local_divs = local_division_cache_paths(
        release,
        sorted(set(countries)),
        required_subtypes={"locality", "localadmin", "county", "region", "country", "dependency"},
    )
    div_url = (
        local_divs[0].as_posix()
        if local_divs is not None
        else f"s3://overturemaps-us-west-2/release/{release}/theme=divisions/type=division/*"
    )
    cc_sql = ", ".join(f"'{c}'" for c in sorted(set(countries)))
    src_note = "local cache" if local_divs is not None else "S3"
    print(
        f"Stage A: Fetching Overture ({release}) division QIDs ({src_note}) for {len(missing):,} cities "
        f"across {len(set(countries))} countries...",
        flush=True,
    )
    t0 = time.time()
    con = duckdb.connect()
    con.execute("INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2'; SET threads=4;")
    rows = con.execute(
        f"""
        SELECT id, wikidata
        FROM read_parquet('{div_url}')
        WHERE country IN ({cc_sql})
          AND subtype IN ('locality', 'localadmin', 'county', 'region', 'country', 'dependency')
          AND wikidata IS NOT NULL
        """
    ).fetchall()
    con.close()

    matched = 0
    for cid, qid in rows:
        if cid in needed_ids and qid:
            cached[cid] = qid
            matched += 1
    for cid in missing:
        if cid not in cached:
            cached[cid] = None
    QID_CACHE.write_text(json.dumps(cached, separators=(",", ":")), encoding="utf-8")
    print(
        f"Stage A: Matched {matched:,}/{len(needed_ids):,} cities ({matched / max(1, len(needed_ids)) * 100:.1f}%) "
        f"to direct Overture QIDs in {time.time() - t0:.1f}s",
        flush=True,
    )
    return cached


def _pick_best_locality_qid(
    city: dict[str, Any],
    cc: str,
    locs: list[tuple[str | None, float | None, str, float | None, float | None]],
) -> str | None:
    """Rank Overture `locality` candidates inside a city's boundary polygon."""
    if not locs:
        return None
    name_cands = _clean_city_name_candidates(city["name"], city.get("local_name"), cc)
    folded_cands = [fold_for_key(c) for c in name_cands if fold_for_key(c)]
    cand_tokens = [set(fc.split()) for fc in folded_cands if len(fc) >= 3]
    c_lat = float(city["lat"])
    c_lon = float(city["lon"])

    best: tuple[int, float, float, str] | None = None
    for loc_name, loc_pop, qid, l_lat, l_lon in locs:
        if not qid:
            continue
        lf = fold_for_key(loc_name or "")
        pop = float(loc_pop or 0.0)
        dist = _haversine_km(c_lat, c_lon, float(l_lat), float(l_lon)) if (l_lat is not None and l_lon is not None) else 999.0

        tier = 0
        if lf and lf in folded_cands:
            tier = 3
        elif lf and len(lf) >= 3 and any(
            lf.startswith(fc + " ") or fc.startswith(lf + " ") or (
                len(lf.split()) >= 1 and any(toks <= set(lf.split()) or set(lf.split()) <= toks for toks in cand_tokens if toks)
            )
            for fc in folded_cands
        ):
            tier = 2
        elif dist <= 15.0 or pop >= 5000.0:
            tier = 1
        else:
            continue

        score_tuple = (tier, pop, -dist, qid)
        if best is None or score_tuple > best:
            best = score_tuple

    return best[3] if best else None


def fetch_locality_qids_in_polygons(
    release: str,
    cfg: dict[str, Any],
    cities_by_cc: dict[str, list[dict[str, Any]]],
    needed_cities: list[tuple[str, dict[str, Any]]],
    force: bool = False,
) -> dict[str, str | None]:
    """Resolve Overture `subtype='locality'` QIDs lying inside city boundary polygons."""
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cached: dict[str, str | None] = {}
    if LOCALITY_QID_CACHE.exists() and not force:
        cached = json.loads(LOCALITY_QID_CACHE.read_text(encoding="utf-8"))

    missing_items = [(cc, c) for cc, c in needed_cities if c["id"] not in cached]
    if not missing_items:
        hits = sum(1 for _, c in needed_cities if cached.get(c["id"]))
        print(
            f"Stage B: Using cached locality-in-polygon QIDs ({hits:,}/{len(needed_cities):,} matched).",
            flush=True,
        )
        return cached

    polygons_pq = fetch_city_polygons(cfg, cities_by_cc, force=False)

    from enrich_road_width import _effective_overture_countries

    cfg_by_cc = {c["code"]: c for c in cfg["countries"]}
    ov_by_cc = {c["code"]: _effective_overture_countries(c, cfg_by_cc) for c in cfg["countries"]}
    wanted_rows = []
    for cc, c in missing_items:
        ov_list = ov_by_cc.get(cc, [cc])
        for oc in ov_list:
            wanted_rows.append({"city_id": c["id"], "cc": cc, "overture_country": oc})
    wanted_df = pd.DataFrame(wanted_rows)
    ov_countries = sorted(wanted_df["overture_country"].unique().tolist())
    ov_sql = ", ".join(f"'{c}'" for c in ov_countries)
    from overture_fast import local_division_cache_paths
    local_divs = local_division_cache_paths(release, ov_countries)
    div_url = (
        local_divs[0].as_posix()
        if local_divs is not None
        else f"s3://overturemaps-us-west-2/release/{release}/theme=divisions/type=division/*"
    )
    src_note = "local cache" if local_divs is not None else "S3"

    print(
        f"Stage B: Spatial-joining {len(missing_items):,} polygons against Overture `locality` QIDs ({src_note}) "
        f"across {len(ov_countries)} Overture countries...",
        flush=True,
    )
    t0 = time.time()
    con = duckdb.connect()
    con.execute(
        "INSTALL spatial; LOAD spatial; "
        "INSTALL httpfs; LOAD httpfs; "
        "SET s3_region='us-west-2'; "
        "SET geometry_always_xy = true; "
        "SET threads = 4;"
    )
    con.register("wanted_loc_cities", wanted_df)
    rows = con.execute(
        f"""
        WITH cp AS (
            SELECT w.city_id, w.overture_country,
                   ST_GeomFromWKB(p.geom_wkb) AS geom,
                   p.xmin, p.xmax, p.ymin, p.ymax
            FROM read_parquet('{polygons_pq.as_posix()}') p
            JOIN wanted_loc_cities w
              ON p.city_id = w.city_id
             AND p.country_code = w.cc
        ),
        locs AS (
            SELECT d.country, d.names.primary AS loc_name, d.population, d.wikidata,
                   d.geometry AS pt, d.bbox,
                   (d.bbox.xmin + d.bbox.xmax) / 2.0 AS l_lon,
                   (d.bbox.ymin + d.bbox.ymax) / 2.0 AS l_lat
            FROM read_parquet('{div_url}') d
            WHERE d.country IN ({ov_sql})
              AND d.subtype = 'locality'
              AND d.wikidata IS NOT NULL
        )
        SELECT cp.city_id, l.loc_name, l.population, l.wikidata, l.l_lat, l.l_lon
        FROM cp
        JOIN locs l
          ON l.country = cp.overture_country
         AND l.bbox.xmin <= cp.xmax AND l.bbox.xmax >= cp.xmin
         AND l.bbox.ymin <= cp.ymax AND l.bbox.ymax >= cp.ymin
         AND ST_Within(l.pt, cp.geom)
        """
    ).fetchall()
    con.close()

    by_cid: dict[str, list[tuple[str | None, float | None, str, float | None, float | None]]] = defaultdict(list)
    for cid, lname, lpop, qid, llat, llon in rows:
        by_cid[cid].append((lname, lpop, qid, llat, llon))

    new_hits = 0
    for cc, c in missing_items:
        cid = c["id"]
        best_qid = _pick_best_locality_qid(c, cc, by_cid.get(cid, []))
        cached[cid] = best_qid
        if best_qid:
            new_hits += 1

    LOCALITY_QID_CACHE.write_text(json.dumps(cached, separators=(",", ":")), encoding="utf-8")
    print(
        f"Stage B: Resolved {new_hits:,}/{len(missing_items):,} new locality QIDs inside polygons "
        f"in {time.time() - t0:.1f}s",
        flush=True,
    )
    return cached


def fetch_wikidata_entities(
    qids: set[str],
    client: _PoliteHttpClient,
    workers: int = 4,
) -> dict[str, dict[str, Any]]:
    """Fetch and cache Wikidata entity claims/labels/coords in batches of 50."""
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cached: dict[str, dict[str, Any]] = {}
    if FOUNDED_V2_CACHE.exists():
        cached = json.loads(FOUNDED_V2_CACHE.read_text(encoding="utf-8"))

    missing = sorted(q for q in qids if q and q not in cached)
    if not missing:
        return cached

    batches = [missing[i : i + 50] for i in range(0, len(missing), 50)]
    print(f"Stage C: Fetching {len(missing):,} Wikidata entities in {len(batches)} batches...", flush=True)
    t0 = time.time()

    def _work(batch: list[str]) -> dict[str, dict[str, Any]]:
        data = client.get_json(
            WIKIDATA_API,
            {
                "action": "wbgetentities",
                "ids": "|".join(batch),
                "props": "labels|claims",
                "format": "json",
            },
        )
        if data.get("error"):
            raise RuntimeError(f"Wikidata wbgetentities error: {data['error']}")
        out: dict[str, dict[str, Any]] = {}
        entities = data.get("entities") or {}
        for qid in batch:
            ent = entities.get(qid)
            if ent and not ent.get("missing"):
                out[qid] = _extract_entity_claims(ent)
            elif entities:
                out[qid] = _extract_entity_claims({})
        return out

    with ThreadPoolExecutor(max_workers=workers) as pool:
        futs = [pool.submit(_work, b) for b in batches]
        done = 0
        for fut in as_completed(futs):
            cached.update(fut.result())
            done += 1
            if done % 30 == 0 or done == len(batches):
                print(f"  Completed {done}/{len(batches)} entity batches ({time.time() - t0:.1f}s)...", flush=True)
                FOUNDED_V2_CACHE.write_text(
                    json.dumps(cached, ensure_ascii=False, separators=(",", ":")),
                    encoding="utf-8",
                )

    FOUNDED_V2_CACHE.write_text(
        json.dumps(cached, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    return cached


def _expand_linked_qids(
    seed_qids: set[str],
    ent_map: dict[str, dict[str, Any]],
    client: _PoliteHttpClient,
    workers: int = 4,
) -> dict[str, dict[str, Any]]:
    """Fetch 1-hop P36 (capital), P1365 (replaces), and name-check P131 entities."""
    hop1: set[str] = set()
    for q in seed_qids:
        ent = ent_map.get(q)
        if not ent:
            continue
        hop1.update(ent.get("p36") or [])
        y_inc = ent.get("y_inc")
        if y_inc is None or y_inc >= 1965:
            hop1.update(ent.get("p1365") or [])
        if y_inc is not None and y_inc >= 1965 and (ent.get("p1365") or []):
            hop1.update(ent.get("p131") or [])

    if hop1 - set(ent_map.keys()):
        ent_map = fetch_wikidata_entities(hop1, client, workers=workers)

    # Second mini-hop: P36 on P1365 predecessor entities (e.g. dissolved municipality -> town center)
    hop2: set[str] = set()
    for q in hop1:
        ent = ent_map.get(q)
        if ent:
            hop2.update(ent.get("p36") or [])
    if hop2 - set(ent_map.keys()):
        ent_map = fetch_wikidata_entities(hop2, client, workers=workers)
    return ent_map


def _resolve_wiki_langs(cc: str, cfg_map: dict[str, Any], concepts_meta: dict[str, Any]) -> list[str]:
    langs_raw: list[str] = []
    if cc in concepts_meta:
        langs_raw.extend(concepts_meta[cc].get("search_langs") or [])
    if cc in cfg_map:
        langs_raw.extend(cfg_map[cc].get("languages") or [])
    langs_raw.append("en")
    out: list[str] = []
    for lg in langs_raw:
        mapped = _WIKI_LANG_MAP.get(lg, lg)
        if mapped and mapped not in out:
            out.append(mapped)
    return out[:2] if len(out) >= 2 else out


def fetch_geosearch_qids(
    remaining_cities: list[tuple[str, dict[str, Any]]],
    existing_qids_by_cid: dict[str, list[str]],
    cfg_map: dict[str, Any],
    concepts_meta: dict[str, Any],
    client: _PoliteHttpClient,
    force: bool = False,
) -> dict[str, list[str]]:
    """Coordinate-verified (<=10km) Wikipedia exact-title + geosearch fallback for undated cities."""
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cached: dict[str, list[str]] = {}
    if GEOSEARCH_QID_CACHE.exists() and not force:
        cached = json.loads(GEOSEARCH_QID_CACHE.read_text(encoding="utf-8"))

    todo = [(cc, c) for cc, c in remaining_cities if c["id"] not in cached]
    if not todo:
        hits = sum(1 for _, c in remaining_cities if cached.get(c["id"]))
        print(
            f"Stage D: Using cached Wikipedia coordinate fallback ({hits:,}/{len(remaining_cities):,} matched).",
            flush=True,
        )
        return cached

    t0 = time.time()
    cands_by_cid: dict[str, list[str]] = {}
    wiki_langs_by_cid: dict[str, list[str]] = {}
    title_to_cids: dict[tuple[str, str], list[tuple[str, dict[str, Any]]]] = defaultdict(list)

    for cc, c in todo:
        cid = c["id"]
        cands = _clean_city_name_candidates(c["name"], c.get("local_name"), cc)
        cands_by_cid[cid] = cands
        wlangs = _resolve_wiki_langs(cc, cfg_map, concepts_meta)
        wiki_langs_by_cid[cid] = wlangs
        for wlg in wlangs:
            for t in cands[:4]:
                title_to_cids[(wlg, t)].append((cid, c))

    # Sub-step D1: Fast batched Wikipedia titles + coordinates + wikibase_item (40 titles/request)
    titles_by_lang: dict[str, list[str]] = defaultdict(list)
    for wlg, t in title_to_cids:
        titles_by_lang[wlg].append(t)

    d1_batches: list[tuple[str, list[str]]] = []
    for wlg, tlist in sorted(titles_by_lang.items()):
        uniq_t = sorted(set(tlist))
        for i in range(0, len(uniq_t), 40):
            d1_batches.append((wlg, uniq_t[i : i + 40]))

    print(
        f"Stage D1: Batched Wikipedia lookup+coords for {len(todo):,} cities across "
        f"{len(d1_batches)} batches ({len(titles_by_lang)} languages)...",
        flush=True,
    )
    matched_qids_by_cid: dict[str, list[str]] = defaultdict(list)
    lock = threading.Lock()

    def _d1_batch(job: tuple[str, list[str]]) -> None:
        wlg, batch = job
        wp_url = f"https://{wlg}.wikipedia.org/w/api.php"
        data = client.get_json(
            wp_url,
            {
                "action": "query",
                "prop": "pageprops|coordinates",
                "ppprop": "wikibase_item",
                "colimit": "max",
                "redirects": 1,
                "titles": "|".join(batch),
                "format": "json",
            },
        )
        qdata = data.get("query") or {}
        norm_map = {n["from"]: n["to"] for n in (qdata.get("normalized") or [])}
        redir_map = {r["from"]: r["to"] for r in (qdata.get("redirects") or [])}
        page_by_title: dict[str, tuple[str, float, float]] = {}
        for p in (qdata.get("pages") or {}).values():
            qid = (p.get("pageprops") or {}).get("wikibase_item")
            coords = p.get("coordinates") or []
            title = p.get("title")
            if qid and title and coords:
                c0 = coords[0]
                if c0.get("lat") is not None and c0.get("lon") is not None:
                    page_by_title[title] = (qid, float(c0["lat"]), float(c0["lon"]))

        for req_t in batch:
            cur_t = norm_map.get(req_t, req_t)
            for _ in range(3):
                if cur_t in redir_map:
                    cur_t = redir_map[cur_t]
                else:
                    break
            hit = page_by_title.get(cur_t)
            if not hit:
                continue
            qid, wlat, wlon = hit
            for cid, city in title_to_cids[(wlg, req_t)]:
                if _haversine_km(float(city["lat"]), float(city["lon"]), wlat, wlon) <= 10.0:
                    with lock:
                        if qid not in matched_qids_by_cid[cid]:
                            matched_qids_by_cid[cid].append(qid)

    with ThreadPoolExecutor(max_workers=4) as pool:
        futs = [pool.submit(_d1_batch, job) for job in d1_batches]
        done = 0
        for fut in as_completed(futs):
            fut.result()
            done += 1
            if done % 80 == 0 or done == len(d1_batches):
                print(f"  Stage D1 {done}/{len(d1_batches)} batches ({time.time() - t0:.1f}s)...", flush=True)

    # Sub-step D2: generator=geosearch (<=10km) ONLY for cities that STILL have zero QIDs
    zero_qid_todo = [
        (cc, c)
        for cc, c in todo
        if not existing_qids_by_cid.get(c["id"]) and not matched_qids_by_cid.get(c["id"])
    ]
    if zero_qid_todo:
        print(
            f"Stage D2: Wikipedia geosearch (<=10km) for {len(zero_qid_todo):,} remaining cities with 0 QIDs...",
            flush=True,
        )
        t_d2 = time.time()

        def _d2_city(item: tuple[str, dict[str, Any]]) -> None:
            cc, city = item
            cid = city["id"]
            c_lat = float(city["lat"])
            c_lon = float(city["lon"])
            cands = cands_by_cid[cid]
            folded_cands = {fold_for_key(x) for x in cands if fold_for_key(x)}

            found: list[str] = []
            for wlg in wiki_langs_by_cid[cid]:
                wp_url = f"https://{wlg}.wikipedia.org/w/api.php"
                data = client.get_json(
                    wp_url,
                    {
                        "action": "query",
                        "generator": "geosearch",
                        "ggscoord": f"{c_lat}|{c_lon}",
                        "ggsradius": 10000,
                        "ggslimit": 50,
                        "prop": "pageprops|coordinates",
                        "ppprop": "wikibase_item",
                        "format": "json",
                    },
                    timeout=20,
                )
                pages = list((data.get("query") or {}).get("pages", {}).values())
                scored: list[tuple[int, float, str]] = []
                for p in pages:
                    qid = (p.get("pageprops") or {}).get("wikibase_item")
                    title = (p.get("title") or "").strip()
                    coords = p.get("coordinates") or []
                    if not qid or not title or not coords:
                        continue
                    wlat = float(coords[0].get("lat"))
                    wlon = float(coords[0].get("lon"))
                    dist = _haversine_km(c_lat, c_lon, wlat, wlon)
                    if dist > 10.0:
                        continue
                    t_clean = _PARENS_SUFFIX_RE.sub("", title).strip()
                    t_comma = _COMMA_QUALIFIER_RE.sub("", t_clean).strip()
                    f1 = fold_for_key(title)
                    f2 = fold_for_key(t_clean)
                    f3 = fold_for_key(t_comma)
                    if f1 in folded_cands or f2 in folded_cands or f3 in folded_cands:
                        tier = 2 if (f1 in folded_cands or f2 in folded_cands) else 1
                        scored.append((tier, -dist, qid))
                scored.sort(reverse=True)
                for _, _, qid in scored:
                    if qid not in found:
                        found.append(qid)
                if found:
                    break

            if found:
                with lock:
                    matched_qids_by_cid[cid].extend(q for q in found if q not in matched_qids_by_cid[cid])

        with ThreadPoolExecutor(max_workers=4) as pool:
            futs = [pool.submit(_d2_city, item) for item in zero_qid_todo]
            done = 0
            for fut in as_completed(futs):
                fut.result()
                done += 1
                if done % 200 == 0 or done == len(zero_qid_todo):
                    print(f"  Stage D2 {done}/{len(zero_qid_todo)} ({time.time() - t_d2:.1f}s)...", flush=True)
                    with lock:
                        partial = dict(cached)
                        for _, cc_item in todo:
                            cid_item = cc_item["id"]
                            if cid_item in matched_qids_by_cid:
                                partial[cid_item] = matched_qids_by_cid[cid_item][:3]
                    GEOSEARCH_QID_CACHE.write_text(json.dumps(partial, separators=(",", ":")), encoding="utf-8")

    for _, c in todo:
        cid = c["id"]
        cached[cid] = matched_qids_by_cid.get(cid, [])[:3]

    GEOSEARCH_QID_CACHE.write_text(json.dumps(cached, separators=(",", ":")), encoding="utf-8")
    d_hits = sum(1 for _, c in todo if cached.get(c["id"]))
    print(f"Stage D: Matched {d_hits:,}/{len(todo):,} cities via coordinate-verified Wikipedia.", flush=True)
    return cached


def _spearman(xs: list[float], ys: list[float]) -> float | None:
    if len(xs) < 5:
        return None
    s1 = pd.Series(xs)
    s2 = pd.Series(ys)
    val = s1.rank().corr(s2.rank())
    return round(float(val), 3) if pd.notna(val) else None


def main() -> None:
    parser = argparse.ArgumentParser(description="Enrich World Street Rarity cities with Wikidata founding years.")
    parser.add_argument("--countries", default="", help="Comma-separated country codes (default: all)")
    parser.add_argument("--force", action="store_true", help="Re-evaluate all cities ignoring existing city JSON dates")
    args = parser.parse_args()

    cfg = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    concepts_meta = (
        json.loads(CONCEPTS_CFG_PATH.read_text(encoding="utf-8")).get("countries_meta", {})
        if CONCEPTS_CFG_PATH.exists()
        else {}
    )
    release = cfg["overture_release"]
    summary_path = DATA_DIR / "summary.json"
    summary = json.loads(summary_path.read_text(encoding="utf-8"))

    cfg_map = {c["code"]: c for c in cfg["countries"]}
    selected_codes = {c.strip().upper() for c in args.countries.split(",") if c.strip()}

    cities_by_cc: dict[str, list[dict[str, Any]]] = {}
    target_cities: list[tuple[str, dict[str, Any]]] = []
    target_ov_countries: set[str] = set()

    for cs in summary["countries"]:
        code = cs["code"]
        cpath = DATA_DIR / "countries" / f"{code}.json"
        clist = json.loads(cpath.read_text(encoding="utf-8"))
        cities_by_cc[code] = clist
        if selected_codes and code not in selected_codes:
            continue

        c_cfg = cfg_map.get(code, {})
        area_mode = c_cfg.get("area_mode", "locality")
        from enrich_road_width import _effective_overture_countries

        ov_list = _effective_overture_countries(c_cfg, cfg_map) if c_cfg else [code]
        is_admin_country = area_mode != "locality" or code in ADMIN_LOCALITY_COUNTRIES

        for c in clist:
            yr = c.get("founded_year")
            if args.force or ("founded_year" not in c) or yr is None or yr >= 1965 or is_admin_country:
                target_cities.append((code, c))
                target_ov_countries.update(ov_list)

    target_ids = {c["id"] for _, c in target_cities}
    client = _PoliteHttpClient(min_interval=0.06)

    # Stage A: Direct Overture QIDs
    qid_map = fetch_overture_qids(release, target_ids, sorted(target_ov_countries)) if target_ids else {}

    # Stage B: Locality-in-polygon QID fallback
    stage_b_needed = [
        (cc, c)
        for cc, c in target_cities
        if not qid_map.get(c["id"])
        or cfg_map.get(cc, {}).get("area_mode", "locality") != "locality"
        or cc in ADMIN_LOCALITY_COUNTRIES
    ]
    loc_qid_map = (
        fetch_locality_qids_in_polygons(release, cfg, cities_by_cc, stage_b_needed, force=args.force)
        if stage_b_needed
        else {}
    )

    # Stage C: Rich Wikidata entity fetch + P36/P1365/P131 1-hop expansion
    seed_qids: set[str] = set()
    for _, c in target_cities:
        cid = c["id"]
        if qid_map.get(cid):
            seed_qids.add(qid_map[cid])  # type: ignore[arg-type]
        if loc_qid_map.get(cid):
            seed_qids.add(loc_qid_map[cid])  # type: ignore[arg-type]

    ent_map = fetch_wikidata_entities(seed_qids, client) if seed_qids else {}
    if seed_qids:
        ent_map = _expand_linked_qids(seed_qids, ent_map, client)

    # Preliminary resolution to identify cities still lacking a non-merger historical date
    existing_qids_by_cid: dict[str, list[str]] = {}
    stage_d_needed: list[tuple[str, dict[str, Any]]] = []
    for cc, c in target_cities:
        cid = c["id"]
        pq = qid_map.get(cid)
        lq = loc_qid_map.get(cid)
        extras = [lq] if (lq and lq != pq) else []
        existing_qids_by_cid[cid] = [q for q in (pq, lq) if q]
        cands = _clean_city_name_candidates(c["name"], c.get("local_name"), cc)
        yr, _ = _resolve_best_founded_year(pq, extras, ent_map, cands)
        if yr is None or yr >= 1965:
            stage_d_needed.append((cc, c))

    # Stage D: Coordinate-verified Wikipedia fallback (<=10 km)
    geo_qid_map: dict[str, list[str]] = {}
    if stage_d_needed:
        geo_qid_map = fetch_geosearch_qids(
            stage_d_needed, existing_qids_by_cid, cfg_map, concepts_meta, client, force=args.force
        )
        new_d_qids = {q for qs in geo_qid_map.values() for q in qs if q}
        if new_d_qids - set(ent_map.keys()):
            ent_map = fetch_wikidata_entities(new_d_qids, client)
            ent_map = _expand_linked_qids(new_d_qids, ent_map, client)

    target_id_set = target_ids
    total_with_year = 0
    total_cities = 0
    print("\n=== FOUNDING YEAR COVERAGE & RARITY CORRELATION BY COUNTRY ===")
    print(f"{'CC':4} {'Name':22} {'Cities':>6} {'HasYr':>6} {'Cov%':>6} {'MedYr':>6} {'rho(Yr,Rar)':>11}")
    print("-" * 70)

    for cs in summary["countries"]:
        code = cs["code"]
        clist = cities_by_cc[code]
        xs, ys = [], []
        yrs = []
        changed = False
        for c in clist:
            cid = c["id"]
            if cid in target_id_set:
                pq = qid_map.get(cid)
                lq = loc_qid_map.get(cid)
                gqs = geo_qid_map.get(cid, [])
                extras: list[str] = []
                for q in [lq, *gqs]:
                    if q and q != pq and q not in extras:
                        extras.append(q)
                cands = _clean_city_name_candidates(c["name"], c.get("local_name"), code)
                new_yr, new_ftype = _resolve_best_founded_year(pq, extras, ent_map, cands)
                # Preserve an earlier pre-existing date if our resolved QIDs yielded None (unless old date was >= 1965 merger)
                old_yr = c.get("founded_year")
                old_ftype = c.get("founded_type")
                if new_yr is not None:
                    if old_yr is not None and old_yr < 1965 and old_yr < new_yr:
                        yr, ftype = old_yr, old_ftype
                    else:
                        yr, ftype = new_yr, new_ftype
                else:
                    # Clear if old date came from a confirmed merger or municipal-reform entity
                    all_cands = [pq, *extras]
                    was_merger = any(
                        _is_merger_entity(ent_map.get(q), old_yr) for q in all_cands if q
                    )
                    if was_merger:
                        yr, ftype = None, None
                    else:
                        yr, ftype = old_yr, old_ftype

                if ("founded_year" not in c) or c.get("founded_year") != yr or c.get("founded_type") != ftype:
                    c["founded_year"] = yr
                    c["founded_type"] = ftype
                    changed = True
            else:
                yr = c.get("founded_year")

            if yr is not None:
                yrs.append(yr)
                xs.append(float(yr))
                ys.append(float(c["rarity_mean_sqrt"]))

        cov_pct = round(len(yrs) / max(1, len(clist)) * 100.0, 1)
        rho = _spearman(xs, ys)
        med_yr = int(round(float(pd.Series(yrs).median()))) if yrs else None
        cs["founded_coverage_pct"] = cov_pct
        cs["median_founded_year"] = med_yr
        cs["spearman_founded_rarity"] = rho
        if not cs.get("is_benchmark"):
            total_with_year += len(yrs)
            total_cities += len(clist)

        if changed:
            (DATA_DIR / "countries" / f"{code}.json").write_text(
                json.dumps(clist, ensure_ascii=False, separators=(",", ":")),
                encoding="utf-8",
            )
        rho_s = f"{rho:+.3f}" if rho is not None else "   —  "
        med_s = f"{med_yr:6d}" if med_yr is not None else "     —"
        print(f"{code:4} {cs['name'][:22]:22} {len(clist):6d} {len(yrs):6d} {cov_pct:5.1f}% {med_s} {rho_s:>11}")

    # Refresh legacy wikidata_founded.json for compatibility
    legacy_founded: dict[str, list[Any]] = {}
    if FOUNDED_CACHE.exists():
        legacy_founded = json.loads(FOUNDED_CACHE.read_text(encoding="utf-8"))
    for qid, ent in ent_map.items():
        y_inc, y_rec = ent.get("y_inc"), ent.get("y_rec")
        if y_inc is not None and y_rec is not None:
            legacy_founded[qid] = [y_rec, "earliest_record"] if y_rec < y_inc else [y_inc, "founded"]
        elif y_inc is not None:
            legacy_founded[qid] = [y_inc, "founded"]
        elif y_rec is not None:
            legacy_founded[qid] = [y_rec, "earliest_record"]
        else:
            legacy_founded[qid] = [None, None]
    FOUNDED_CACHE.write_text(json.dumps(legacy_founded, separators=(",", ":")), encoding="utf-8")

    now_utc = datetime.now(timezone.utc)
    summary["updated_at"] = now_utc.strftime("%Y-%m-%d")
    summary["updated_at_iso"] = now_utc.strftime("%Y-%m-%d %H:%M UTC")
    summary["total_with_founded_year"] = total_with_year
    summary_path.write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(
        f"\nDONE: {total_with_year:,}/{total_cities:,} cities "
        f"({total_with_year / max(1, total_cities) * 100.0:.1f}%) enriched with Wikidata founding/earliest-record years!",
        flush=True,
    )


if __name__ == "__main__":
    main()
