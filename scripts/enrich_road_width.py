#!/usr/bin/env python3
"""Enrich World Street Rarity cities with street width metrics from Microsoft ML Road Detections.

Uses Microsoft Bing Maps ML Road Detections (`microsoft/RoadDetections`, drop `2025.04.28`,
`WidthMeters` attribute, ODbL-1.0) via the cloud-native GeoParquet mirror on Source Cooperative:
  https://data.source.coop/nlebovits/microsoft-ml-road-detections/

Steps:
1. Fetches & caches city boundary polygons once from Overture Maps `division_area`
   (`.cache/city_polygons_{release}_v1.parquet`).
2. Per country, spatially joins Microsoft road segments against city polygons, filters to
   active 250m urban-core cells (>=300m road or >=4 segments, with fallback to all segments
   when <10 urban-core segments), and caches per-city width aggregates in
   `.cache/{CODE}_ms_width_v1.parquet`.
3. Injects `mean_width_m`, `median_width_m`, `p25_width_m`, `p75_width_m`, `p90_width_m`,
   `wide_road_pct`, and `ms_road_segs` into `data/countries/*.json` and country/global
   summaries into `data/summary.json`.
"""
from __future__ import annotations

import argparse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
import io
import json
import math
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import duckdb
import pandas as pd
import pyarrow.parquet as pq
import requests

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))
ROOT = SCRIPT_DIR.parent
CACHE_DIR = ROOT / ".cache"
DATA_DIR = ROOT / "data"
CONFIG_PATH = ROOT / "config" / "countries.json"

MS_ROAD_DETECTIONS_DROP = "2025.04.28"
MS_BASE_URL = (
    "https://data.source.coop/nlebovits/microsoft-ml-road-detections/"
    "road-detections/by_country"
)

# Mapping from config/countries.json codes to Microsoft Road Detections country partitions
ISO2_TO_MS_CODES: dict[str, list[str]] = {
    "IT": ["ITA"],
    "FR": ["FRA"],
    "DE": ["DEU"],
    "ES": ["ESP"],
    "CH": ["CHE", "FRA", "DEU", "ITA", "AUT"],
    "PL": ["POL"],
    "IL": ["ISR", "XXW", "XXH"],
    "RS": ["SRB"],
    "HR": ["HRV"],
    "BA": ["BIH"],
    "ME": ["MNE"],
    "MK": ["MKD"],
    "GB": ["GBR"],
    "IE": ["IRL"],
    "PT": ["PRT"],
    "NL": ["NLD"],
    "BE": ["BEL"],
    "LU": ["LUX"],
    "AT": ["AUT"],
    "CZ": ["CZE"],
    "SK": ["SVK"],
    "HU": ["HUN"],
    "SI": ["SVN"],
    "DK": ["DNK"],
    "SE": ["SWE"],
    "NO": ["NOR"],
    "FI": ["FIN", "ALA"],
    "IS": ["ISL"],
    "EE": ["EST"],
    "LV": ["LVA"],
    "LT": ["LTU"],
    "RO": ["ROU"],
    "BG": ["BGR"],
    "GR": ["GRC"],
    "CY": ["CYP"],
    "MT": ["MLT"],
    "AL": ["ALB"],
    "XK": ["XKS"],
    "UA": ["UKR", "POL", "ROU", "SVK", "HUN", "BLR", "MDA"],
    "BY": ["BLR"],
    "MD": ["MDA", "ROU", "UKR"],
    "RU": ["RUS", "BLR", "UKR", "KAZ", "FIN", "EST", "LVA", "LTU", "POL"],
    "BR": ["BRA"],
    "AR": ["ARG"],
    "CO": ["COL"],
    "PE": ["PER"],
    "VE": ["VEN"],
    "CL": ["CHL"],
    "EC": ["ECU"],
    "BO": ["BOL"],
    "PY": ["PRY"],
    "UY": ["URY"],
    "GY": ["GUY"],
    "SR": ["SUR"],
    "GF": ["GUF"],
    "US": ["USA"],
    "CA": ["CAN"],
    "MX": ["MEX"],
    "BZ": ["BLZ"],
    "GT": ["GTM"],
    "HN": ["HND"],
    "SV": ["SLV"],
    "NI": ["NIC"],
    "CR": ["CRI"],
    "PA": ["PAN"],
    "CU": ["CUB"],
    "DO": ["DOM"],
    "HT": ["HTI"],
    "PR": ["PRI"],
    "GP": ["GLP"],
    "MQ": ["MTQ"],
    "JM": ["JAM"],
    "TT": ["TTO"],
    "BS": ["BHS"],
    "LC": ["LCA"],
    "KY": ["CYM"],
    "TR": ["TUR"],
    "MA": ["MAR"],
    "DZ": ["DZA"],
    "TN": ["TUN"],
    "LY": ["LBY"],
    "EG": ["EGY"],
    "SD": ["SDN"],
    "ML": ["MLI"],
    "SN": ["SEN"],
    "GM": ["GMB"],
    "GN": ["GIN"],
    "SL": ["SLE"],
    "LR": ["LBR"],
    "CI": ["CIV"],
    "BF": ["BFA"],
    "GH": ["GHA"],
    "TG": ["TGO"],
    "BJ": ["BEN"],
    "NG": ["NGA"],
    "CV": ["CPV"],
    "CM": ["CMR"],
    "GQ": ["GNQ"],
    "GA": ["GAB"],
    "CG": ["COG"],
    "CD": ["COD"],
    "AO": ["AGO"],
    "SS": ["SSD"],
    "DJ": ["DJI"],
    "ET": ["ETH"],
    "SO": ["SOM"],
    "KE": ["KEN"],
    "UG": ["UGA"],
    "BI": ["BDI"],
    "TZ": ["TZA"],
    "MW": ["MWI"],
    "MZ": ["MOZ"],
    "ZM": ["ZMB"],
    "ZW": ["ZWE"],
    "MG": ["MDG"],
    "MU": ["MUS"],
    "RE": ["REU"],
    "YT": ["MYT"],
    "NA": ["NAM"],
    "BW": ["BWA"],
    "ZA": ["ZAF"],
    "LS": ["LSO"],
    "SZ": ["SWZ"],
    "IN": ["IND", "PAK"],
    "SA": ["SAU"],
    "AE": ["ARE", "OMN"],
    "QA": ["QAT"],
    "BH": ["BHR"],
    "KW": ["KWT"],
    "OM": ["OMN", "ARE"],
    "YE": ["YEM"],
    "JO": ["JOR"],
    "LB": ["LBN"],
    "SY": ["SYR"],
    "IQ": ["IRQ"],
    "IR": ["IRN"],
    "PS": ["XXW", "XXG", "ISR", "JOR", "EGY"],
    "ID": ["IDN"],
    "TH": ["THA"],
    "VN": ["VNM"],
    "PH": ["PHL"],
    "MY": ["MYS", "SGP", "BRN"],
    "SG": ["SGP", "MYS"],
    "MM": ["MMR"],
    "KH": ["KHM"],
    "LA": ["LAO"],
    "BN": ["BRN", "MYS"],
    "KZ": ["KAZ", "RUS"],
    "UZ": ["UZB", "KAZ", "KGZ", "TJK"],
    "KG": ["KGZ", "KAZ", "UZB"],
    "TJ": ["TJK", "UZB", "KGZ"],
    "TM": ["TKM"],
    "AF": ["AFG"],
    "MN": ["MNG"],
    "GE": ["GEO", "ARM", "AZE", "TUR", "RUS"],
    "AM": ["ARM", "GEO", "AZE", "IRN", "TUR"],
    "AZ": ["AZE", "GEO", "ARM", "IRN", "RUS"],
    "AU": ["AUS"],
    "NZ": ["NZL"],
    "PG": ["PNG"],
    "FJ": ["FJI"],
    "NC": ["NCL"],
    "PF": ["PYF"],
    "VU": ["VUT"],
    "PK": ["PAK", "IND"],
    "BD": ["BGD", "IND"],
    "NP": ["NPL", "IND"],
    "LK": ["LKA"],
    "BT": ["BTN", "IND"],
    "TW": ["TWN"],
    "CN": [],
    "JP": [],
    "KR": [],
    "HK": [],
    "MO": [],
    # Issue #22 microstates, dependent territories & remaining global territories
    "AD": ["AND", "ESP", "FRA"],
    "LI": ["LIE", "CHE", "AUT"],
    "SM": ["SMR", "ITA"],
    "MC": ["MCO", "FRA"],
    "VA": ["VAT", "ITA"],
    "GI": ["GIB", "ESP"],
    "AX": ["ALA", "FIN"],
    "MF": ["MAF", "SXM"],
    "SX": ["SXM", "MAF"],
    "TL": ["TLS", "IDN"],
    "AG": ["ATG"],
    "AI": ["AIA"],
    "AS": ["ASM"],
    "AW": ["ABW"],
    "BB": ["BRB"],
    "BL": ["BLM"],
    "BQ": ["BES"],
    "CC": ["CCK"],
    "CF": ["CAF"],
    "CK": ["COK"],
    "CW": ["CUW"],
    "CX": ["CXR"],
    "DM": ["DMA"],
    "ER": ["ERI"],
    "FK": ["FLK"],
    "FM": ["FSM"],
    "FO": ["FRO"],
    "GD": ["GRD"],
    "GG": ["GGY"],
    "GU": ["GUM"],
    "GW": ["GNB"],
    "IM": ["IMN"],
    "JE": ["JEY"],
    "KI": ["KIR"],
    "KM": ["COM"],
    "KN": ["KNA"],
    "MH": ["MHL"],
    "MP": ["MNP"],
    "MR": ["MRT"],
    "MS": ["MSR"],
    "MV": ["MDV"],
    "NE": ["NER"],
    "NU": ["NIU"],
    "PN": ["PCN"],
    "PW": ["PLW"],
    "RW": ["RWA"],
    "SB": ["SLB"],
    "SC": ["SYC"],
    "SH": ["SHN"],
    "ST": ["STP"],
    "TC": ["TCA"],
    "TD": ["TCD"],
    "TO": ["TON"],
    "TV": ["TUV"],
    "VC": ["VCT"],
    "VG": ["VGB"],
    "VI": ["VIR"],
    "WS": ["WSM"],
    # Verified HTTP 404 in Microsoft ML Road Detections 2025.04.28
    "BM": [],
    "GL": [],
    "KP": [],
    "NF": [],
    "PM": [],
    "SJ": [],
}

WIDTH_FIELDS = (
    "mean_width_m",
    "median_width_m",
    "p25_width_m",
    "p75_width_m",
    "p90_width_m",
    "wide_road_pct",
    "ms_road_segs",
)

_AREA_MODE_TO_SUBTYPE = {
    "locality": "locality",
    "localadmin_spatial": "localadmin",
    "county_spatial": "county",
    "region_spatial": "region",
    "county_direct": "county",
    "region_direct": "region",
    "country_polygon": "country",
}


def _spearman(xs: list[float], ys: list[float]) -> float | None:
    if len(xs) < 5:
        return None
    s1 = pd.Series(xs)
    s2 = pd.Series(ys)
    val = s1.rank().corr(s2.rank())
    return round(float(val), 3) if pd.notna(val) else None


def _connect(threads: int = 2) -> duckdb.DuckDBPyConnection:
    con = duckdb.connect()
    con.execute(
        "INSTALL spatial; LOAD spatial; "
        "INSTALL httpfs; LOAD httpfs; "
        "SET s3_region='us-west-2'; "
        "SET geometry_always_xy = true; "
        f"SET threads = {threads};"
    )
    return con


class _HttpRangeFile(io.RawIOBase):
    """Minimal seekable HTTP Range file adapter for targeted PyArrow Parquet row-group reads."""

    def __init__(
        self,
        url: str,
        session: requests.Session | None = None,
        size: int | None = None,
        timeout: int = 45,
    ) -> None:
        self.url = url
        self.sess = session or requests.Session()
        self.timeout = timeout
        if size is None:
            r = self.sess.head(url, timeout=timeout)
            r.raise_for_status()
            self.size = int(r.headers["Content-Length"])
        else:
            self.size = size
        self.pos = 0

    def readable(self) -> bool:
        return True

    def seekable(self) -> bool:
        return True

    def seek(self, offset: int, whence: int = io.SEEK_SET) -> int:
        if whence == io.SEEK_SET:
            self.pos = offset
        elif whence == io.SEEK_CUR:
            self.pos += offset
        elif whence == io.SEEK_END:
            self.pos = self.size + offset
        return self.pos

    def tell(self) -> int:
        return self.pos

    def readinto(self, b: bytearray | memoryview) -> int:
        data = self.read(len(b))
        n = len(data)
        b[:n] = data
        return n

    def read(self, n: int = -1) -> bytes:
        if n == 0 or self.pos >= self.size:
            return b""
        end = self.size - 1 if n < 0 else min(self.size - 1, self.pos + n - 1)
        for attempt in range(4):
            try:
                r = self.sess.get(
                    self.url,
                    headers={"Range": f"bytes={self.pos}-{end}"},
                    timeout=self.timeout,
                )
                r.raise_for_status()
                data = r.content
                self.pos += len(data)
                return data
            except Exception:
                if attempt == 3:
                    raise
                time.sleep(1.5 * (attempt + 1))
        return b""


def _s3_to_https_overture(s3_url: str) -> str:
    prefix = "s3://overturemaps-us-west-2/"
    if s3_url.startswith(prefix):
        return "https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/" + s3_url[len(prefix):]
    return s3_url


def _effective_overture_countries(
    c_cfg: dict[str, Any],
    cfg_by_cc: dict[str, dict[str, Any]],
) -> list[str]:
    """Return deduplicated Overture country codes for a country, including absorbed sources."""
    out: list[str] = []
    ov = c_cfg.get("overture_country", c_cfg["code"])
    for oc in (ov if isinstance(ov, list) else [ov]):
        if oc not in out:
            out.append(oc)
    src_cc = c_cfg.get("absorb_hebrew_majority_from")
    if src_cc and src_cc in cfg_by_cc:
        src_ov = cfg_by_cc[src_cc].get("overture_country", src_cc)
        for oc in (src_ov if isinstance(src_ov, list) else [src_ov]):
            if oc not in out:
                out.append(oc)
    return out


def fetch_city_polygons(
    cfg: dict[str, Any],
    cities_by_cc: dict[str, list[dict[str, Any]]],
    force: bool = False,
) -> Path:
    """Fetch and cache division_area polygons once for all configured cities."""
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    release = cfg["overture_release"]
    polygons_pq = CACHE_DIR / f"city_polygons_{release}_v1.parquet"

    cfg_by_cc = {c["code"]: c for c in cfg["countries"]}
    wanted_rows: list[dict[str, Any]] = []
    wanted_pairs: set[tuple[str, str]] = set()
    for c_cfg in cfg["countries"]:
        code = c_cfg["code"]
        clist = cities_by_cc.get(code, [])
        if not clist:
            continue
        ov_list = _effective_overture_countries(c_cfg, cfg_by_cc)
        area_mode = c_cfg.get("area_mode", "locality")
        if area_mode == "country_union":
            continue
        subtype = _AREA_MODE_TO_SUBTYPE.get(area_mode, "locality")
        allow_county = area_mode == "locality_or_county_spatial"
        allow_region = bool(c_cfg.get("unify_regions"))
        allow_dependency = area_mode == "country_polygon"
        for city in clist:
            wanted_pairs.add((code, city["id"]))
            for oc in ov_list:
                wanted_rows.append({
                    "country_code": code,
                    "overture_country": oc,
                    "city_id": city["id"],
                    "allowed_subtype": subtype,
                    "allow_county": allow_county,
                    "allow_region": allow_region,
                    "allow_dependency": allow_dependency,
                    "lat": float(city["lat"]) if city.get("lat") is not None else None,
                    "lon": float(city["lon"]) if city.get("lon") is not None else None,
                })
    total_wanted = len(wanted_pairs)

    has_existing = False
    if polygons_pq.exists() and not force:
        con = duckdb.connect()
        existing_pairs = set(
            con.execute(
                f"SELECT country_code, city_id FROM read_parquet('{polygons_pq.as_posix()}')"
            ).fetchall()
        )
        con.close()
        missing_rows = [
            r for r in wanted_rows if (r["country_code"], r["city_id"]) not in existing_pairs
        ]
        if not missing_rows:
            print(
                f"Using cached city polygons ({len(existing_pairs):,}/{total_wanted:,}): {polygons_pq.name}",
                flush=True,
            )
            return polygons_pq
        has_existing = bool(existing_pairs)
        if has_existing:
            wanted_rows = missing_rows
            missing_ccs = sorted({r["country_code"] for r in missing_rows})
            missing_city_cnt = len({(r["country_code"], r["city_id"]) for r in missing_rows})
            print(
                f"Incremental polygon fetch: keeping {len(existing_pairs):,} cached polygons, "
                f"fetching {missing_city_cnt:,} missing cities across {len(missing_ccs)} countries...",
                flush=True,
            )

    wanted_df = pd.DataFrame(wanted_rows)
    ov_countries = sorted(wanted_df["overture_country"].unique().tolist())
    ov_sql = ", ".join(f"'{c}'" for c in ov_countries)
    area_url = f"s3://overturemaps-us-west-2/release/{release}/theme=divisions/type=division_area/*"

    # Build strict per-(overture_country, subtype) filter so giant region/county polygons
    # (e.g. RU oblasts, BR states, DE/FR regions) are never read when only localities are needed.
    cfg_by_cc = {c["code"]: c for c in cfg["countries"]}
    subtypes_by_ov: dict[str, set[str]] = {}
    regions_by_ov: dict[str, set[str] | None] = {}
    pts_by_ov: dict[str, list[tuple[float, float]]] = {}
    missing_pts_ov: set[str] = set()
    for r in wanted_rows:
        oc = r["overture_country"]
        st_set = subtypes_by_ov.setdefault(oc, set())
        st_set.add(r["allowed_subtype"])
        if r["allow_county"]:
            st_set.add("county")
        if r["allow_region"]:
            st_set.add("region")
        if r["allow_dependency"]:
            st_set.add("dependency")
        if r["lat"] is not None and r["lon"] is not None:
            pts_by_ov.setdefault(oc, []).append((r["lon"], r["lat"]))
        else:
            missing_pts_ov.add(oc)
        ov_reg = cfg_by_cc.get(r["country_code"], {}).get("overture_region")
        if ov_reg is None:
            regions_by_ov[oc] = None
        elif oc not in regions_by_ov:
            regions_by_ov[oc] = {ov_reg}
        elif regions_by_ov[oc] is not None:
            regions_by_ov[oc].add(ov_reg)
    ov_subtype_clauses: list[str] = []
    for oc, sts in sorted(subtypes_by_ov.items()):
        st_sql = ", ".join(f"'{s}'" for s in sorted(sts))
        extra = ""
        if oc not in missing_pts_ov and pts_by_ov.get(oc):
            xs = [p[0] for p in pts_by_ov[oc]]
            ys = [p[1] for p in pts_by_ov[oc]]
            extra += (
                f" AND a.bbox.xmax >= {min(xs) - 5.0} AND a.bbox.xmin <= {max(xs) + 5.0}"
                f" AND a.bbox.ymax >= {min(ys) - 5.0} AND a.bbox.ymin <= {max(ys) + 5.0}"
            )
        regs = regions_by_ov.get(oc)
        if regs:
            reg_sql = ", ".join(f"'{rg}'" for rg in sorted(regs))
            extra += f" AND a.region IN ({reg_sql})"
        ov_subtype_clauses.append(f"(a.country = '{oc}' AND a.subtype IN ({st_sql}){extra})")
    ov_subtype_sql = " OR ".join(ov_subtype_clauses)

    from overture_fast import local_division_cache_paths
    all_req_sts = {s for sts in subtypes_by_ov.values() for s in sts}
    local_divs = local_division_cache_paths(release, ov_countries, required_subtypes=all_req_sts)
    if local_divs is not None:
        local_area_pq = local_divs[1]
        print(
            f"Extracting city polygons from local cache {local_area_pq.name} "
            f"for {len(wanted_df):,} cities across {len(ov_countries)} Overture countries...",
            flush=True,
        )
        t0 = time.time()
        tmp_pq = polygons_pq.with_suffix(".tmp.parquet")
        union_existing_sql = (
            f"UNION ALL SELECT country_code, city_id, geom_wkb, xmin, xmax, ymin, ymax FROM read_parquet('{polygons_pq.as_posix()}')"
            if has_existing
            else ""
        )
        con = duckdb.connect()
        con.execute("INSTALL spatial; LOAD spatial; SET geometry_always_xy = true;")
        con.register("wanted_cities", wanted_df)
        con.execute(
            f"""
            COPY (
                SELECT w.country_code,
                       a.division_id AS city_id,
                       ST_AsWKB(ST_Union_Agg(a.geometry)) AS geom_wkb,
                       MIN(a.bbox.xmin) AS xmin,
                       MAX(a.bbox.xmax) AS xmax,
                       MIN(a.bbox.ymin) AS ymin,
                       MAX(a.bbox.ymax) AS ymax
                FROM read_parquet('{local_area_pq.as_posix()}') a
                JOIN wanted_cities w
                  ON a.division_id = w.city_id
                 AND a.country = w.overture_country
                 AND (
                     a.subtype = w.allowed_subtype
                     OR (w.allow_county AND a.subtype = 'county')
                     OR (w.allow_region AND a.subtype = 'region')
                     OR (w.allow_dependency AND a.subtype = 'dependency')
                 )
                 AND (
                     w.lat IS NULL OR w.lon IS NULL OR (
                         a.bbox.xmax >= w.lon - 5.0 AND a.bbox.xmin <= w.lon + 5.0
                         AND a.bbox.ymax >= w.lat - 5.0 AND a.bbox.ymin <= w.lat + 5.0
                     )
                 )
                WHERE a.country IN ({ov_sql})
                  AND a.is_land = true
                  AND ({ov_subtype_sql})
                GROUP BY w.country_code, a.division_id
                {union_existing_sql}
            ) TO '{tmp_pq.as_posix()}' (FORMAT PARQUET)
            """
        )
        con.close()
        tmp_pq.replace(polygons_pq)
        con = duckdb.connect()
        stats = con.execute(
            f"SELECT country_code, COUNT(*) AS cnt FROM read_parquet('{polygons_pq.as_posix()}') GROUP BY country_code"
        ).fetchall()
        con.close()
        matched_map = dict(stats)
        total_matched = sum(matched_map.values())
        print(
            f"Cached {total_matched:,}/{total_wanted:,} city polygons from local cache "
            f"({total_matched / max(1, total_wanted) * 100.0:.1f}%) in {time.time() - t0:.1f}s",
            flush=True,
        )
        for code in sorted({r["country_code"] for r in wanted_rows}):
            exp_n = len(cities_by_cc.get(code, []))
            got_n = matched_map.get(code, 0)
            if got_n < exp_n:
                print(f"  [{code}] Polygon note: matched {got_n}/{exp_n} cities", flush=True)
        return polygons_pq

    print(
        f"Fetching Overture ({release}) division_area polygons via metadata + targeted row groups "
        f"for {len(wanted_df):,} cities across {len(ov_countries)} Overture countries...",
        flush=True,
    )
    t0 = time.time()
    con = _connect(threads=4)
    con.register("wanted_cities", wanted_df)
    hits = con.execute(
        f"""
        SELECT w.country_code, a.division_id AS city_id, a.filename, a.file_row_number
        FROM read_parquet('{area_url}', filename=true, file_row_number=true) a
        JOIN wanted_cities w
          ON a.division_id = w.city_id
         AND a.country = w.overture_country
         AND (
             a.subtype = w.allowed_subtype
             OR (w.allow_county AND a.subtype = 'county')
             OR (w.allow_region AND a.subtype = 'region')
             OR (w.allow_dependency AND a.subtype = 'dependency')
         )
         AND (
             w.lat IS NULL OR w.lon IS NULL OR (
                 a.bbox.xmax >= w.lon - 5.0 AND a.bbox.xmin <= w.lon + 5.0
                 AND a.bbox.ymax >= w.lat - 5.0 AND a.bbox.ymin <= w.lat + 5.0
             )
         )
        WHERE a.country IN ({ov_sql})
          AND a.is_land = true
          AND ({ov_subtype_sql})
        """
    ).fetchall()
    meta_rows = con.execute(
        f"""
        SELECT file_name, row_group_id, MAX(row_group_num_rows) AS rg_rows
        FROM parquet_metadata('{area_url}')
        GROUP BY file_name, row_group_id
        ORDER BY file_name, row_group_id
        """
    ).fetchall()
    con.close()

    rg_ranges: dict[str, list[tuple[int, int, int]]] = defaultdict(list)
    cum_rows: dict[str, int] = defaultdict(int)
    for fname, rg_id, rg_rows in meta_rows:
        start = cum_rows[fname]
        end = start + int(rg_rows)
        rg_ranges[fname].append((int(rg_id), start, end))
        cum_rows[fname] = end

    by_rg: dict[tuple[str, int], list[tuple[int, str, str]]] = defaultdict(list)
    for cc, cid, fname, rn in hits:
        rn_i = int(rn)
        https_url = _s3_to_https_overture(str(fname))
        for rg_id, start, end in rg_ranges[str(fname)]:
            if start <= rn_i < end:
                by_rg[(https_url, rg_id)].append((rn_i - start, str(cc), str(cid)))
                break

    print(
        f"  Metadata scan matched {len(hits):,} area rows across {len(by_rg):,} row groups "
        f"in {time.time() - t0:.1f}s; downloading geometry row groups...",
        flush=True,
    )

    file_info: dict[str, tuple[int, Any]] = {}
    with requests.Session() as sess:
        for https_url in sorted({u for u, _ in by_rg}):
            hrf = _HttpRangeFile(https_url, session=sess)
            pf = pq.ParquetFile(hrf)
            file_info[https_url] = (hrf.size, pf.metadata)

    def _fetch_rg(item: tuple[tuple[str, int], list[tuple[int, str, str]]]) -> list[dict[str, Any]]:
        (https_url, rg_id), targets = item
        size, file_meta = file_info[https_url]
        with requests.Session() as sess:
            hrf = _HttpRangeFile(https_url, session=sess, size=size)
            tbl = pq.ParquetFile(hrf, metadata=file_meta).read_row_group(
                rg_id, columns=["division_id", "geometry", "bbox"]
            )
        div_ids = tbl["division_id"].to_pylist()
        geoms = tbl["geometry"].to_pylist()
        bboxes = tbl["bbox"].to_pylist()
        rows_out: list[dict[str, Any]] = []
        for rg_offset, cc, cid in targets:
            assert str(div_ids[rg_offset]) == cid, f"Row-group offset mismatch for {cc}:{cid}"
            bb = bboxes[rg_offset]
            rows_out.append({
                "country_code": cc,
                "city_id": cid,
                "geom_wkb": bytes(geoms[rg_offset]),
                "xmin": float(bb["xmin"]),
                "xmax": float(bb["xmax"]),
                "ymin": float(bb["ymin"]),
                "ymax": float(bb["ymax"]),
            })
        return rows_out

    fetched_rows: list[dict[str, Any]] = []
    rg_items = list(by_rg.items())
    with ThreadPoolExecutor(max_workers=6) as pool:
        futs = [pool.submit(_fetch_rg, item) for item in rg_items]
        done = 0
        for fut in as_completed(futs):
            fetched_rows.extend(fut.result())
            done += 1
            if done % 10 == 0 or done == len(rg_items):
                print(
                    f"  Downloaded {done}/{len(rg_items)} geometry row groups ({time.time() - t0:.1f}s)...",
                    flush=True,
                )

    tmp_pq = polygons_pq.with_suffix(".tmp.parquet")
    union_existing_sql = (
        f"UNION ALL SELECT country_code, city_id, geom_wkb, xmin, xmax, ymin, ymax FROM read_parquet('{polygons_pq.as_posix()}')"
        if has_existing
        else ""
    )
    con = duckdb.connect()
    con.execute("INSTALL spatial; LOAD spatial; SET geometry_always_xy = true;")
    if fetched_rows:
        con.register("fetched_rows", pd.DataFrame(fetched_rows))
        fetched_sql = """
            SELECT country_code,
                   city_id,
                   ST_AsWKB(ST_Union_Agg(ST_GeomFromWKB(geom_wkb))) AS geom_wkb,
                   MIN(xmin) AS xmin,
                   MAX(xmax) AS xmax,
                   MIN(ymin) AS ymin,
                   MAX(ymax) AS ymax
            FROM fetched_rows
            GROUP BY country_code, city_id
        """
    else:
        fetched_sql = (
            "SELECT '' AS country_code, '' AS city_id, NULL::BLOB AS geom_wkb, "
            "0.0 AS xmin, 0.0 AS xmax, 0.0 AS ymin, 0.0 AS ymax WHERE false"
        )
    con.execute(
        f"""
        COPY (
            {fetched_sql}
            {union_existing_sql}
        ) TO '{tmp_pq.as_posix()}' (FORMAT PARQUET)
        """
    )
    con.close()
    tmp_pq.replace(polygons_pq)
    con = duckdb.connect()
    stats = con.execute(
        f"""
        SELECT country_code, COUNT(*) AS cnt
        FROM read_parquet('{polygons_pq.as_posix()}')
        GROUP BY country_code
        """
    ).fetchall()
    con.close()

    matched_map = dict(stats)
    total_matched = sum(matched_map.values())
    print(
        f"Cached {total_matched:,}/{total_wanted:,} city polygons "
        f"({total_matched / max(1, total_wanted) * 100.0:.1f}%) in {time.time() - t0:.1f}s",
        flush=True,
    )
    for code in sorted({r["country_code"] for r in wanted_rows}):
        exp_n = len(cities_by_cc.get(code, []))
        got_n = matched_map.get(code, 0)
        if got_n < exp_n:
            print(f"  [{code}] Polygon note: matched {got_n}/{exp_n} cities", flush=True)
    return polygons_pq


def extract_country_widths(
    code: str,
    polygons_pq: Path,
    force: bool = False,
    target_city_ids: set[str] | None = None,
) -> Path:
    """Compute and cache per-city road width aggregates for one country."""
    if code not in ISO2_TO_MS_CODES:
        raise KeyError(f"Country code {code!r} is missing from ISO2_TO_MS_CODES")

    out_pq = CACHE_DIR / f"{code}_ms_width_v1.parquet"
    incremental_ids: set[str] | None = None
    if out_pq.exists() and not force:
        if target_city_ids is None:
            return out_pq
        con_chk = duckdb.connect()
        existing_ids = {
            str(r[0])
            for r in con_chk.execute(
                f"SELECT city_id FROM read_parquet('{out_pq.as_posix()}')"
            ).fetchall()
        }
        con_chk.close()
        missing_ids = target_city_ids - existing_ids
        if not missing_ids:
            return out_pq
        incremental_ids = missing_ids
        print(
            f"[{code}] Incremental width extraction for {len(incremental_ids):,} new cities "
            f"(keeping {len(existing_ids):,} cached)...",
            flush=True,
        )

    ms_codes = ISO2_TO_MS_CODES[code]
    if not ms_codes:
        con_empty = duckdb.connect()
        con_empty.execute(
            f"""
            COPY (
                SELECT ''::VARCHAR AS city_id,
                       0::INTEGER AS ms_road_segs,
                       0.0::DOUBLE AS mean_width_m,
                       0.0::DOUBLE AS median_width_m,
                       0.0::DOUBLE AS p25_width_m,
                       0.0::DOUBLE AS p75_width_m,
                       0.0::DOUBLE AS p90_width_m,
                       0.0::DOUBLE AS wide_road_pct
                WHERE false
            ) TO '{out_pq.as_posix()}' (FORMAT PARQUET)
            """
        )
        con_empty.close()
        print(f"[{code}] Upstream Microsoft ML Road Detections partition absent; wrote empty cache", flush=True)
        return out_pq
    urls = [f"{MS_BASE_URL}/country={mc}/{mc}.parquet" for mc in ms_codes]
    url_list = "[" + ", ".join(f"'{u}'" for u in urls) + "]"

    last_err: Exception | None = None
    for attempt in range(3):
        con: duckdb.DuckDBPyConnection | None = None
        try:
            t0 = time.time()
            con = _connect(threads=2)
            city_filter_sql = ""
            if incremental_ids is not None:
                con.register("inc_city_ids", pd.DataFrame({"city_id": sorted(incremental_ids)}))
                city_filter_sql = " AND city_id IN (SELECT city_id FROM inc_city_ids)"

            bbox_row = con.execute(
                f"""
                SELECT MIN(xmin), MIN(ymin), MAX(xmax), MAX(ymax), COUNT(*)
                FROM read_parquet('{polygons_pq.as_posix()}')
                WHERE country_code = '{code}'{city_filter_sql}
                """
            ).fetchone()
            if not bbox_row or bbox_row[4] == 0:
                if incremental_ids is not None:
                    con.close()
                    return out_pq
                raise RuntimeError(f"[{code}] No polygons found in {polygons_pq}")

            c_xmin = float(bbox_row[0]) - 0.001
            c_ymin = float(bbox_row[1]) - 0.001
            c_xmax = float(bbox_row[2]) + 0.001
            c_ymax = float(bbox_row[3]) + 0.001

            tmp_out = out_pq.with_suffix(".tmp.parquet")
            union_old_sql = (
                f"UNION ALL SELECT * FROM read_parquet('{out_pq.as_posix()}')"
                if incremental_ids is not None
                else ""
            )

            con.execute(
                f"""
                COPY (
                    WITH cities AS (
                        SELECT city_id,
                               ST_GeomFromWKB(geom_wkb) AS geom,
                               xmin, xmax, ymin, ymax
                        FROM read_parquet('{polygons_pq.as_posix()}')
                        WHERE country_code = '{code}'{city_filter_sql}
                    ),
                    ms AS (
                        SELECT width_meters,
                               geometry,
                               bbox,
                               (bbox.xmin + bbox.xmax) / 2.0 AS mid_lon,
                               (bbox.ymin + bbox.ymax) / 2.0 AS mid_lat,
                               ST_Point((bbox.xmin + bbox.xmax) / 2.0, (bbox.ymin + bbox.ymax) / 2.0) AS pt
                        FROM read_parquet({url_list})
                        WHERE width_meters IS NOT NULL
                          AND width_meters > 0
                          AND width_meters <= 45.0
                          AND bbox.xmin <= {c_xmax} AND bbox.xmax >= {c_xmin}
                          AND bbox.ymin <= {c_ymax} AND bbox.ymax >= {c_ymin}
                    ),
                    joined AS (
                        SELECT c.city_id,
                               m.width_meters,
                               GREATEST(
                                   1.0,
                                   ST_Length(ST_Transform(m.geometry, 'EPSG:4326', 'EPSG:3857', true))
                                     * COS(RADIANS(m.mid_lat))
                               ) AS seg_len_m,
                               CAST(FLOOR(m.mid_lon * 111320.0 * COS(RADIANS(m.mid_lat)) / 250.0) AS BIGINT) AS gx,
                               CAST(FLOOR(m.mid_lat * 111320.0 / 250.0) AS BIGINT) AS gy
                        FROM cities c
                        JOIN ms m
                          ON ST_Within(m.pt, c.geom)
                    ),
                    cell_dens AS (
                        SELECT city_id, gx, gy,
                               SUM(seg_len_m) AS cell_m,
                               COUNT(*) AS cell_segs,
                               MEDIAN(width_meters) AS cell_med_w,
                               MEDIAN(seg_len_m) AS cell_med_len,
                               QUANTILE_CONT(width_meters, 0.90) - QUANTILE_CONT(width_meters, 0.25) AS cell_w_spread
                        FROM joined
                        GROUP BY city_id, gx, gy
                    ),
                    tagged AS (
                        SELECT j.city_id, j.width_meters, j.seg_len_m,
                               (d.cell_segs >= 4) AS is_core_urban,
                               (d.cell_m >= 300.0 OR d.cell_segs >= 4) AS is_urban,
                               (
                                   (d.cell_segs >= 15 AND d.cell_med_w >= 20.0 AND d.cell_med_len <= 25.0)
                                   OR (
                                       d.cell_segs >= 6
                                       AND d.cell_med_w >= 23.0
                                       AND d.cell_med_len <= 20.0
                                       AND d.cell_w_spread <= 4.0
                                   )
                               ) AS is_cnn_artifact
                        FROM joined j
                        JOIN cell_dens d USING (city_id, gx, gy)
                    ),
                    city_urban_counts AS (
                        SELECT city_id,
                               COUNT(*) FILTER (WHERE is_core_urban AND NOT is_cnn_artifact) AS core_clean_n,
                               COUNT(*) FILTER (WHERE is_urban AND NOT is_cnn_artifact) AS urb_clean_n,
                               COUNT(*) FILTER (WHERE NOT is_cnn_artifact) AS clean_n
                        FROM tagged
                        GROUP BY city_id
                    ),
                    filtered AS (
                        SELECT t.city_id, t.width_meters, t.seg_len_m
                        FROM tagged t
                        JOIN city_urban_counts u USING (city_id)
                        WHERE CASE
                            WHEN u.core_clean_n >= 10 THEN t.is_core_urban AND NOT t.is_cnn_artifact
                            WHEN u.urb_clean_n >= 10 THEN t.is_urban AND NOT t.is_cnn_artifact
                            WHEN u.clean_n >= 10 THEN NOT t.is_cnn_artifact
                            ELSE true
                        END
                    )
                    SELECT city_id,
                           CAST(COUNT(*) AS INTEGER) AS ms_road_segs,
                           ROUND(SUM(width_meters * seg_len_m) / NULLIF(SUM(seg_len_m), 0), 2) AS mean_width_m,
                           ROUND(MEDIAN(width_meters), 2) AS median_width_m,
                           ROUND(QUANTILE_CONT(width_meters, 0.25), 2) AS p25_width_m,
                           ROUND(QUANTILE_CONT(width_meters, 0.75), 2) AS p75_width_m,
                           ROUND(QUANTILE_CONT(width_meters, 0.90), 2) AS p90_width_m,
                           ROUND(COALESCE(SUM(seg_len_m) FILTER (WHERE width_meters >= 14.0), 0.0) / NULLIF(SUM(seg_len_m), 0) * 100.0, 1) AS wide_road_pct
                    FROM filtered
                    GROUP BY city_id
                    HAVING COUNT(*) >= 10
                    {union_old_sql}
                ) TO '{tmp_out.as_posix()}' (FORMAT PARQUET)
                """
            )
            tmp_out.replace(out_pq)
            n_rows = con.execute(
                f"SELECT COUNT(*) FROM read_parquet('{out_pq.as_posix()}')"
            ).fetchone()[0]
            con.close()
            con = None
            print(
                f"[{code}] Extracted Microsoft road widths for {n_rows:,} cities "
                f"({','.join(ms_codes)}) in {time.time() - t0:.1f}s",
                flush=True,
            )
            return out_pq
        except Exception as exc:
            last_err = exc
            if con is not None:
                try:
                    con.close()
                except Exception:
                    pass
            if attempt < 2:
                wait_s = 2.0 * (attempt + 1)
                print(
                    f"[{code}] Attempt {attempt + 1} failed ({exc}); retrying in {wait_s:.0f}s...",
                    flush=True,
                )
                time.sleep(wait_s)
    raise RuntimeError(f"[{code}] Failed extracting Microsoft road widths after 3 attempts: {last_err}")


def audit_rural_wide_outliers(
    cities_by_cc: dict[str, list[dict[str, Any]]],
    wide_threshold: float = 80.0,
) -> list[dict[str, Any]]:
    """Audit cities with extreme wide-road share (>=80% segments >=14m) and classify root cause."""
    outliers: list[dict[str, Any]] = []
    for cc, clist in cities_by_cc.items():
        for c in clist:
            wide_pct = c.get("wide_road_pct")
            mean_w = c.get("mean_width_m")
            med_w = c.get("median_width_m")
            lat = c.get("lat")
            if wide_pct is None or mean_w is None or med_w is None or lat is None:
                continue
            if float(wide_pct) < wide_threshold:
                continue
            z17_px_m = round(1.1943285 * math.cos(math.radians(float(lat))), 3)
            med_z17_px = round(float(med_w) / z17_px_m, 1) if z17_px_m > 0 else 0.0
            built_share = c.get("built_share_pct")
            if abs(float(lat)) <= 28.0 and med_z17_px <= 14.0 and float(mean_w) <= 16.5:
                cause = "z17_low_lat_unpaved"
            elif built_share is not None and float(built_share) < 5.0:
                cause = "rural_polygon_sprawl"
            else:
                cause = "extreme_wide_outlier"

            outliers.append({
                "country": cc,
                "name": c["name"],
                "id": c["id"],
                "lat": round(float(lat), 4),
                "lon": round(float(c["lon"]), 4) if c.get("lon") is not None else None,
                "streets": int(c.get("streets") or 0),
                "population": c.get("population"),
                "built_share_pct": float(built_share) if built_share is not None else None,
                "ms_road_segs": int(c.get("ms_road_segs") or 0),
                "mean_width_m": float(mean_w),
                "median_width_m": float(med_w),
                "wide_road_pct": float(wide_pct),
                "z17_px_m": z17_px_m,
                "med_z17_px": med_z17_px,
                "cause": cause,
            })

    outliers.sort(key=lambda r: (-r["wide_road_pct"], r["country"], r["name"]))
    return outliers


def compute_country_width_summary(clist: list[dict[str, Any]], cs: dict[str, Any]) -> int:
    """Compute and attach country-level road width stats onto summary dict `cs`; return count with width."""
    with_w = [c for c in clist if c.get("mean_width_m") is not None]
    n_tot = len(clist)
    n_w = len(with_w)

    cs["width_coverage_pct"] = round(n_w / max(1, n_tot) * 100.0, 1)
    if with_w:
        mean_ws = [float(c["mean_width_m"]) for c in with_w]
        p25_ws = [float(c["p25_width_m"]) for c in with_w if c.get("p25_width_m") is not None]
        p90_ws = [float(c["p90_width_m"]) for c in with_w if c.get("p90_width_m") is not None]
        wide_pcts = [float(c["wide_road_pct"]) for c in with_w if c.get("wide_road_pct") is not None]

        cs["median_mean_width_m"] = round(float(pd.Series(mean_ws).median()), 2)
        cs["mean_width_m"] = round(float(pd.Series(mean_ws).mean()), 2)
        cs["median_p25_width_m"] = round(float(pd.Series(p25_ws).median()), 2) if p25_ws else None
        cs["median_p90_width_m"] = round(float(pd.Series(p90_ws).median()), 2) if p90_ws else None
        cs["median_wide_road_pct"] = round(float(pd.Series(wide_pcts).median()), 1) if wide_pcts else None

        len_xs = [float(c["median_street_m"]) for c in with_w if c.get("median_street_m")]
        len_ys = [float(c["mean_width_m"]) for c in with_w if c.get("median_street_m")]
        cs["spearman_len_width"] = _spearman(len_xs, len_ys)

        rar_xs = [float(c["mean_width_m"]) for c in with_w if c.get("rarity_mean_sqrt") is not None]
        rar_ys = [float(c["rarity_mean_sqrt"]) for c in with_w if c.get("rarity_mean_sqrt") is not None]
        cs["spearman_width_rarity"] = _spearman(rar_xs, rar_ys)

        widest = max(with_w, key=lambda c: float(c["mean_width_m"]))
        narrowest = min(with_w, key=lambda c: float(c["mean_width_m"]))
        cs["widest_city"] = {
            "name": widest["name"],
            "mean_width_m": widest["mean_width_m"],
            "median_street_m": widest.get("median_street_m"),
        }
        cs["narrowest_city"] = {
            "name": narrowest["name"],
            "mean_width_m": narrowest["mean_width_m"],
            "median_street_m": narrowest.get("median_street_m"),
        }
    else:
        cs["median_mean_width_m"] = None
        cs["mean_width_m"] = None
        cs["median_p25_width_m"] = None
        cs["median_p90_width_m"] = None
        cs["median_wide_road_pct"] = None
        cs["spearman_len_width"] = None
        cs["spearman_width_rarity"] = None
        cs["widest_city"] = None
        cs["narrowest_city"] = None
    return n_w


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Enrich World Street Rarity cities with Microsoft ML Road Detections widths."
    )
    parser.add_argument(
        "--countries",
        default="",
        help="Comma-separated country codes (default: all configured countries)",
    )
    parser.add_argument(
        "--workers",
        type=int,
        default=4,
        help="Parallel per-country workers (default: 4)",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Ignore per-country road width cache and re-query Source Cooperative",
    )
    parser.add_argument(
        "--force-polygons",
        action="store_true",
        help="Ignore cached city_polygons Parquet and re-fetch from Overture S3",
    )
    args = parser.parse_args()

    cfg = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    summary_path = DATA_DIR / "summary.json"
    summary = json.loads(summary_path.read_text(encoding="utf-8"))

    selected_codes = {c.strip().upper() for c in args.countries.split(",") if c.strip()}
    all_codes = [cs["code"] for cs in summary["countries"]]
    target_codes = [code for code in all_codes if not selected_codes or code in selected_codes]
    if not target_codes:
        raise SystemExit(f"No matching countries for: {args.countries}")

    cities_by_cc: dict[str, list[dict[str, Any]]] = {}
    for code in all_codes:
        cpath = DATA_DIR / "countries" / f"{code}.json"
        cities_by_cc[code] = json.loads(cpath.read_text(encoding="utf-8"))

    polygons_pq = fetch_city_polygons(cfg, cities_by_cc, force=args.force_polygons)

    width_pqs: dict[str, Path] = {}
    if args.workers > 1 and len(target_codes) > 1:
        with ThreadPoolExecutor(max_workers=args.workers) as pool:
            futs = {
                pool.submit(
                    extract_country_widths,
                    code,
                    polygons_pq,
                    args.force,
                    {c["id"] for c in cities_by_cc[code]},
                ): code
                for code in target_codes
            }
            for fut in as_completed(futs):
                code = futs[fut]
                width_pqs[code] = fut.result()
    else:
        for code in target_codes:
            width_pqs[code] = extract_country_widths(
                code,
                polygons_pq,
                force=args.force,
                target_city_ids={c["id"] for c in cities_by_cc[code]},
            )

    print("\n=== MICROSOFT ROAD WIDTH COVERAGE & LENGTH CORRELATION BY COUNTRY ===")
    print(
        f"{'CC':4} {'Name':22} {'Cities':>6} {'HasW':>6} {'Cov%':>6} "
        f"{'MedLen':>7} {'MeanW':>6} {'p25':>5} {'p90':>5} {'Wide%':>6} {'rho(L,W)':>9}"
    )
    print("-" * 92)

    target_set = set(target_codes)
    total_with_width = 0
    total_cities = 0

    for cs in summary["countries"]:
        code = cs["code"]
        clist = cities_by_cc[code]
        is_bench = bool(cs.get("is_benchmark"))
        if not is_bench:
            total_cities += len(clist)

        if code in target_set:
            wdf = pd.read_parquet(width_pqs[code])
            wmap: dict[str, dict[str, Any]] = {}
            for row in wdf.to_dict("records"):
                cid = str(row["city_id"])
                wmap[cid] = {
                    "ms_road_segs": int(row["ms_road_segs"]),
                    "mean_width_m": float(row["mean_width_m"]),
                    "median_width_m": float(row["median_width_m"]),
                    "p25_width_m": float(row["p25_width_m"]),
                    "p75_width_m": float(row["p75_width_m"]),
                    "p90_width_m": float(row["p90_width_m"]),
                    "wide_road_pct": float(row["wide_road_pct"]),
                }
            for city in clist:
                w = wmap.get(city["id"])
                for f in WIDTH_FIELDS:
                    city[f] = w[f] if w else None

            n_w = compute_country_width_summary(clist, cs)
            (DATA_DIR / "countries" / f"{code}.json").write_text(
                json.dumps(clist, ensure_ascii=False, separators=(",", ":")),
                encoding="utf-8",
            )
            rho = cs.get("spearman_len_width")
            rho_s = f"{rho:+.3f}" if rho is not None else "   —   "
            mw_s = f"{cs['median_mean_width_m']:5.2f}m" if cs.get("median_mean_width_m") is not None else "    —"
            p25_s = f"{cs['median_p25_width_m']:5.2f}" if cs.get("median_p25_width_m") is not None else "    —"
            p90_s = f"{cs['median_p90_width_m']:5.2f}" if cs.get("median_p90_width_m") is not None else "    —"
            wide_s = f"{cs['median_wide_road_pct']:5.1f}%" if cs.get("median_wide_road_pct") is not None else "     —"
            med_len_s = f"{cs['median_street_m']:6.1f}m" if cs.get("median_street_m") is not None else "      —"
            print(
                f"{code:4} {cs['name'][:22]:22} {len(clist):6d} {n_w:6d} {cs['width_coverage_pct']:5.1f}% "
                f"{med_len_s} {mw_s} {p25_s} {p90_s} {wide_s} {rho_s:>9}"
            )
            if not is_bench:
                total_with_width += n_w
        else:
            if not is_bench:
                total_with_width += sum(1 for c in clist if c.get("mean_width_m") is not None)

    now_utc = datetime.now(timezone.utc)
    summary["updated_at"] = now_utc.strftime("%Y-%m-%d")
    summary["updated_at_iso"] = now_utc.strftime("%Y-%m-%d %H:%M UTC")
    summary["total_with_road_width"] = total_with_width
    summary["ms_road_detections_drop"] = MS_ROAD_DETECTIONS_DROP
    summary_path.write_text(
        json.dumps(summary, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(
        f"\nDONE: {total_with_width:,}/{total_cities:,} cities "
        f"({total_with_width / max(1, total_cities) * 100.0:.1f}%) enriched with Microsoft ML road widths!"
    )
    outliers = audit_rural_wide_outliers(cities_by_cc, wide_threshold=80.0)
    print(f"\n=== RURAL WIDE-ROAD OUTLIER AUDIT (wide_road_pct >= 80.0%: {len(outliers)} cities) ===")
    for o in outliers:
        print(
            f"  {o['country']:3s} {o['name']:24s} wide={o['wide_road_pct']:5.1f}% "
            f"meanW={o['mean_width_m']:5.2f}m medW={o['median_width_m']:5.2f}m "
            f"({o['med_z17_px']:.1f}px @ {o['z17_px_m']:.2f}m/px) segs={o['ms_road_segs']:4d} "
            f"built={o['built_share_pct']}% -> {o['cause']}"
        )


if __name__ == "__main__":
    main()
