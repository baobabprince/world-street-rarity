#!/usr/bin/env python3
"""Low-bandwidth, resumable Overture Maps GeoParquet reader using STAC pruning,
cached Parquet footers, two-pass row-group filtering, and parallel HTTP Range reads."""
from __future__ import annotations

from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
import io
import json
import math
import os
from pathlib import Path
import struct
import threading
import time
from typing import Any, Iterable

import duckdb
import numpy as np
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq
import requests

SCRIPT_DIR = Path(__file__).resolve().parent
ROOT = SCRIPT_DIR.parent
CACHE_DIR = ROOT / ".cache"

DEFAULT_CHUNK_BYTES = 65536  # 64 KB
DEFAULT_WORKERS = 48
DEFAULT_RG_CONCURRENCY = 8
COALESCE_GAP_BYTES = 32768  # 32 KB
TARGET_ASIA_COUNTRIES = (
    "PK", "BD", "NP", "LK", "BT", "MV",
    "CN", "JP", "KR", "KP", "TW", "HK", "MO",
)
ASIA_OVERALL_BBOX = (60.5, -1.0, 146.5, 54.0)
URBAN_CLASSES_SET = {
    "primary", "secondary", "tertiary", "residential",
    "unclassified", "living_street", "pedestrian",
}

_LOCAL = threading.local()
_CHUNK_POOL_LOCK = threading.Lock()
_CHUNK_POOL: ThreadPoolExecutor | None = None


def _get_chunk_pool(workers: int = DEFAULT_WORKERS) -> ThreadPoolExecutor:
    global _CHUNK_POOL
    with _CHUNK_POOL_LOCK:
        if _CHUNK_POOL is None:
            _CHUNK_POOL = ThreadPoolExecutor(max_workers=max(16, workers))
        return _CHUNK_POOL


def _session() -> requests.Session:
    sess = getattr(_LOCAL, "sess", None)
    if sess is None:
        sess = requests.Session()
        adapter = requests.adapters.HTTPAdapter(pool_connections=32, pool_maxsize=32)
        sess.mount("https://", adapter)
        sess.mount("http://", adapter)
        _LOCAL.sess = sess
    return sess


def _bbox_intersects(a: tuple[float, float, float, float] | list[float], b: tuple[float, float, float, float] | list[float]) -> bool:
    return a[2] >= b[0] and a[0] <= b[2] and a[3] >= b[1] and a[1] <= b[3]


def _asset_href(val: Any) -> str:
    return val["href"] if isinstance(val, dict) else str(val)


def _fetch_json(url: str, timeout: int = 30) -> dict[str, Any]:
    for attempt in range(4):
        try:
            r = _session().get(url, timeout=timeout)
            r.raise_for_status()
            return r.json()
        except Exception:
            if attempt == 3:
                raise
            time.sleep(1.0 * (attempt + 1))
    return {}


def _fetch_stac_collection(release: str, theme: str, type_: str) -> list[dict[str, Any]]:
    col_url = f"https://stac.overturemaps.org/{release}/{theme}/{type_}/collection.json"
    col = _fetch_json(col_url)
    item_hrefs = [lnk["href"] for lnk in col.get("links", []) if lnk.get("rel") == "item"]

    def _get_item(href: str) -> dict[str, Any]:
        it = _fetch_json(href)
        assets = it.get("assets") or {}
        return {
            "id": str(it["id"]),
            "bbox": [float(x) for x in it["bbox"]],
            "aws_url": _asset_href(assets["aws"]),
            "azure_url": _asset_href(assets["azure"]) if "azure" in assets else _asset_href(assets["aws"]),
        }

    items: list[dict[str, Any]] = []
    with ThreadPoolExecutor(max_workers=min(16, max(1, len(item_hrefs)))) as pool:
        futs = [pool.submit(_get_item, h) for h in item_hrefs]
        for fut in as_completed(futs):
            items.append(fut.result())
    items.sort(key=lambda x: x["id"])
    return items


def load_stac_index(release: str, force: bool = False) -> dict[str, list[dict[str, Any]]]:
    """Load or fetch the Overture STAC file index (bboxes + AWS/Azure URLs)
    for divisions, segments and buildings."""
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cache_path = CACHE_DIR / f"overture_stac_{release}.json"
    targets = [
        ("divisions/division", "divisions", "division"),
        ("divisions/division_area", "divisions", "division_area"),
        ("transportation/segment", "transportation", "segment"),
        ("buildings/building", "buildings", "building"),
    ]
    result: dict[str, list[dict[str, Any]]] = {}
    if cache_path.exists() and not force:
        result = json.loads(cache_path.read_text(encoding="utf-8"))
        # Older caches predate the buildings collection (geometry-fix
        # fallback); merge in the pilot's buildings STAC cache if present.
        if "buildings/building" not in result:
            pilot_stac = CACHE_DIR / "pilot_buildings_stac.json"
            if pilot_stac.exists():
                result["buildings/building"] = json.loads(
                    pilot_stac.read_text(encoding="utf-8"))
    missing = [(k, t, ty) for k, t, ty in targets if k not in result]
    if not missing:
        return result

    t0 = time.time()
    for key, theme, type_ in missing:
        result[key] = _fetch_stac_collection(release, theme, type_)
        print(f"[stac] {key}: indexed {len(result[key])} files", flush=True)

    tmp = cache_path.with_suffix(f".tmp{os.getpid()}.json")
    tmp.write_text(json.dumps(result, separators=(",", ":")), encoding="utf-8")
    tmp.replace(cache_path)
    print(f"[stac] Cached index to {cache_path.name} in {time.time() - t0:.1f}s", flush=True)
    return result


def stac_files_for_bboxes(
    release: str,
    theme: str,
    type_: str,
    bboxes: Iterable[tuple[float, float, float, float] | list[float]],
) -> list[dict[str, Any]]:
    idx = load_stac_index(release)
    items = idx[f"{theme}/{type_}"]
    bb_list = list(bboxes)
    if not bb_list:
        return []
    return [it for it in items if any(_bbox_intersects(it["bbox"], b) for b in bb_list)]


def _get_range_bytes(item: dict[str, Any], start: int, end: int, timeout: int = 45, prefer_mirror: int = 0) -> bytes:
    urls = [item["aws_url"], item.get("azure_url") or item["aws_url"]]
    if prefer_mirror % 2 == 1:
        urls = [urls[1], urls[0]]
    expected = end - start + 1
    last_err: Exception | None = None
    for attempt in range(6):
        url = urls[attempt % len(urls)]
        try:
            r = _session().get(
                url,
                headers={"Range": f"bytes={start}-{end}"},
                timeout=timeout,
            )
            if r.status_code not in (200, 206):
                raise RuntimeError(f"HTTP {r.status_code} for {url} bytes={start}-{end}")
            data = r.content
            if r.status_code == 200:
                data = data[start : end + 1]
            if len(data) != expected:
                raise RuntimeError(f"Short range read: got {len(data)} of {expected} bytes")
            return data
        except Exception as exc:
            last_err = exc
            time.sleep(min(8.0, 0.8 * (attempt + 1)))
    raise RuntimeError(f"Range fetch failed for {item['id']} bytes={start}-{end}: {last_err}")


def _fetch_spans_parallel(
    item: dict[str, Any],
    spans: list[tuple[int, int]],
    chunk_bytes: int = DEFAULT_CHUNK_BYTES,
    workers: int = DEFAULT_WORKERS,
) -> tuple[list[tuple[int, bytes]], int]:
    """Coalesce [start, end] inclusive byte spans and download them via parallel HTTP Range chunks."""
    if not spans:
        return [], 0
    ordered = sorted(spans)
    merged: list[list[int]] = []
    for s, e in ordered:
        if e < s:
            continue
        if merged and s <= merged[-1][1] + COALESCE_GAP_BYTES:
            if e > merged[-1][1]:
                merged[-1][1] = e
        else:
            merged.append([s, e])

    chunks: list[tuple[int, int, int]] = []  # (span_idx, start, end)
    total_bytes = 0
    for si, (ms, me) in enumerate(merged):
        total_bytes += me - ms + 1
        pos = ms
        while pos <= me:
            ce = min(me, pos + chunk_bytes - 1)
            chunks.append((si, pos, ce))
            pos = ce + 1

    pool = _get_chunk_pool(workers)
    futs = {
        pool.submit(_get_range_bytes, item, cs, ce, 45, idx): (si, cs)
        for idx, (si, cs, ce) in enumerate(chunks)
    }
    results: dict[tuple[int, int], bytes] = {}
    for fut in as_completed(futs):
        si, cs = futs[fut]
        results[(si, cs)] = fut.result()

    out_spans: list[tuple[int, bytes]] = []
    for si, (ms, me) in enumerate(merged):
        buf = bytearray()
        pos = ms
        while pos <= me:
            buf.extend(results[(si, pos)])
            pos += chunk_bytes
        out_spans.append((ms, bytes(buf)))
    return out_spans, total_bytes


class _SparseRangeBuf(io.RawIOBase):
    """Seekable sparse buffer backed by pre-fetched byte spans, cached footer, and live fallback."""

    def __init__(
        self,
        item: dict[str, Any],
        size: int,
        footer_bytes: bytes,
        spans: list[tuple[int, bytes]],
    ) -> None:
        self.item = item
        self.size = size
        footer_start = size - len(footer_bytes)
        all_spans = [(0, b"PAR1"), (footer_start, footer_bytes), *spans]
        all_spans.sort(key=lambda x: x[0])
        self.spans = all_spans
        self.pos = 0
        self.fallback_bytes = 0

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
        out = bytearray()
        cur = self.pos
        while cur <= end:
            found = False
            for sp_start, sp_data in self.spans:
                sp_end = sp_start + len(sp_data) - 1
                if sp_start <= cur <= sp_end:
                    take_end = min(end, sp_end)
                    rel_s = cur - sp_start
                    rel_e = take_end - sp_start + 1
                    out.extend(sp_data[rel_s:rel_e])
                    cur = take_end + 1
                    found = True
                    break
            if not found:
                # Find nearest upcoming span start so we don't over-fetch
                next_starts = [sp_s for sp_s, _ in self.spans if sp_s > cur]
                miss_end = min(end, next_starts[0] - 1) if next_starts else end
                chunk = _get_range_bytes(self.item, cur, miss_end)
                self.fallback_bytes += len(chunk)
                out.extend(chunk)
                cur = miss_end + 1
        self.pos += len(out)
        return bytes(out)


def get_parquet_meta(
    release: str,
    type_: str,
    item: dict[str, Any],
    workers: int = DEFAULT_WORKERS,
) -> tuple[int, pq.FileMetaData, bytes]:
    """Fetch or load cached Parquet file size, footer bytes, and PyArrow FileMetaData."""
    fdir = CACHE_DIR / "overture_footers" / release / type_
    fdir.mkdir(parents=True, exist_ok=True)
    footer_path = fdir / f"{item['id']}.footer"
    size_path = fdir / f"{item['id']}.size"

    if footer_path.exists() and size_path.exists():
        size = int(size_path.read_text(encoding="utf-8").strip())
        footer_bytes = footer_path.read_bytes()
    else:
        size = -1
        for attempt in range(4):
            url = item["aws_url"] if attempt % 2 == 0 else (item.get("azure_url") or item["aws_url"])
            try:
                r = _session().head(url, timeout=30)
                r.raise_for_status()
                size = int(r.headers["Content-Length"])
                break
            except Exception:
                if attempt == 3:
                    raise
                time.sleep(1.0 * (attempt + 1))
        tail = _get_range_bytes(item, size - 8, size - 1)
        flen = struct.unpack("<I", tail[:4])[0]
        footer_start = size - 8 - flen
        spans, _ = _fetch_spans_parallel(
            item,
            [(footer_start, size - 1)],
            chunk_bytes=DEFAULT_CHUNK_BYTES,
            workers=workers,
        )
        footer_bytes = spans[0][1]
        tmp_f = footer_path.with_name(footer_path.name + ".tmp")
        tmp_s = size_path.with_name(size_path.name + ".tmp")
        tmp_f.write_bytes(footer_bytes)
        tmp_s.write_text(str(size), encoding="utf-8")
        tmp_f.replace(footer_path)
        tmp_s.replace(size_path)

    buf = _SparseRangeBuf(item, size, footer_bytes, [])
    pf = pq.ParquetFile(buf)
    return size, pf.metadata, footer_bytes


def _col_matches(path_in_schema: str, wanted: set[str]) -> bool:
    for w in wanted:
        if path_in_schema == w or path_in_schema.startswith(w + "."):
            return True
    return False


def _rg_bbox_stats(rg: pq.RowGroupMetaData, col_idx: dict[str, int]) -> tuple[float, float, float, float] | None:
    try:
        s_xn = rg.column(col_idx["bbox.xmin"]).statistics
        s_xx = rg.column(col_idx["bbox.xmax"]).statistics
        s_yn = rg.column(col_idx["bbox.ymin"]).statistics
        s_yx = rg.column(col_idx["bbox.ymax"]).statistics
        if s_xn and s_xx and s_yn and s_yx and s_xn.has_min_max and s_xx.has_min_max and s_yn.has_min_max and s_yx.has_min_max:
            return (float(s_xn.min), float(s_yn.min), float(s_xx.max), float(s_yx.max))
    except Exception:
        return None
    return None


def read_rg_columns_parallel(
    item: dict[str, Any],
    size: int,
    meta: pq.FileMetaData,
    footer_bytes: bytes,
    rg_id: int,
    columns: list[str],
    workers: int = DEFAULT_WORKERS,
) -> tuple[pa.Table, int]:
    """Download only the needed leaf columns of one row group in parallel and decode with PyArrow."""
    rg = meta.row_group(rg_id)
    wanted = set(columns)
    spans: list[tuple[int, int]] = []
    for i in range(rg.num_columns):
        cm = rg.column(i)
        if not _col_matches(cm.path_in_schema, wanted):
            continue
        if cm.total_compressed_size <= 0:
            continue
        starts = [x for x in (cm.dictionary_page_offset, cm.data_page_offset) if x is not None and x > 0]
        if not starts:
            continue
        s = min(starts)
        e = s + cm.total_compressed_size - 1
        spans.append((s, e))

    fetched_spans, dl_bytes = _fetch_spans_parallel(item, spans, workers=workers)
    buf = _SparseRangeBuf(item, size, footer_bytes, fetched_spans)
    pf = pq.ParquetFile(buf, metadata=meta)
    tbl = pf.read_row_group(rg_id, columns=columns)
    if buf.fallback_bytes:
        dl_bytes += buf.fallback_bytes
    return tbl, dl_bytes


def _geo_metadata_from_file(meta: pq.FileMetaData) -> dict[bytes, bytes] | None:
    md = meta.metadata or {}
    if b"geo" in md:
        return {b"geo": md[b"geo"]}
    return None


def _write_table_atomic(tbl: pa.Table, out_path: Path, geo_meta: dict[bytes, bytes] | None = None) -> None:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    if geo_meta:
        merged = dict(tbl.schema.metadata or {})
        merged.update(geo_meta)
        tbl = tbl.replace_schema_metadata(merged)
    tmp = out_path.with_suffix(f".tmp{os.getpid()}-{threading.get_ident()}.parquet")
    pq.write_table(tbl, tmp, compression="zstd")
    tmp.replace(out_path)


def _struct_child(tbl: pa.Table, parent: str, child: str) -> pa.ChunkedArray:
    arr = tbl[parent]
    return pc.struct_field(arr, [child])


def _assemble_bbox_struct(p1: pa.Table) -> pa.ChunkedArray:
    xmin = _struct_child(p1, "bbox", "xmin")
    xmax = _struct_child(p1, "bbox", "xmax")
    ymin = _struct_child(p1, "bbox", "ymin")
    ymax = _struct_child(p1, "bbox", "ymax")
    return pa.chunked_array([
        pa.StructArray.from_arrays(
            [xmin.combine_chunks(), xmax.combine_chunks(), ymin.combine_chunks(), ymax.combine_chunks()],
            names=["xmin", "xmax", "ymin", "ymax"],
        )
    ])


def _assemble_names_struct(p1: pa.Table, p2: pa.Table) -> pa.ChunkedArray:
    primary = _struct_child(p1, "names", "primary").combine_chunks()
    common = _struct_child(p2, "names", "common").combine_chunks()
    return pa.chunked_array([
        pa.StructArray.from_arrays([primary, common], names=["primary", "common"])
    ])


def _normalize_div_table(tbl: pa.Table, is_area: bool) -> pa.Table:
    # Ensure consistent non-nullable/nullable struct & geometry field types across RGs
    cols: dict[str, pa.Array] = {}
    for field in tbl.schema:
        cols[field.name] = tbl[field.name].combine_chunks()
    return pa.table(cols, schema=tbl.schema)


def ensure_region_division_cache(
    release: str,
    target_countries: Iterable[str] = TARGET_ASIA_COUNTRIES,
    cache_prefix: str = "asia",
    overall_bbox: tuple[float, float, float, float] = ASIA_OVERALL_BBOX,
    wanted_subtypes: Iterable[str] = ("locality", "localadmin", "county", "region"),
    force: bool = False,
) -> tuple[Path, Path]:
    """Build single-pass local Parquet caches for division and division_area across target countries."""
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    div_out = CACHE_DIR / f"{cache_prefix}_divisions_{release}.parquet"
    area_out = CACHE_DIR / f"{cache_prefix}_division_areas_{release}.parquet"
    sidecar = CACHE_DIR / f"{cache_prefix}_divisions_{release}.countries.json"
    wanted_ccs = sorted(set(target_countries))
    wanted_subtypes_list = sorted(set(wanted_subtypes))

    if not force and div_out.exists() and area_out.exists() and sidecar.exists():
        meta_sc = json.loads(sidecar.read_text(encoding="utf-8"))
        have_ccs = set(meta_sc.get("countries", []))
        have_sts = set(meta_sc.get("subtypes", ["locality", "localadmin", "county", "region"]))
        if set(wanted_ccs).issubset(have_ccs) and set(wanted_subtypes_list).issubset(have_sts):
            return div_out, area_out

    t0 = time.time()
    wanted_cc_set = pa.array(wanted_ccs, type=pa.string())
    wanted_st_set = pa.array(wanted_subtypes_list, type=pa.string())
    total_dl = 0

    for kind, theme, type_, out_path, is_area in [
        ("division", "divisions", "division", div_out, False),
        ("division_area", "divisions", "division_area", area_out, True),
    ]:
        if not force and out_path.exists():
            continue
        # Key RG parts by the exact filter: reusing parts downloaded for a
        # narrower overall_bbox silently dropped divisions in the widened
        # area (RU west, TN/DZ north coast, CN west) in the #8 expansion.
        import hashlib as _hashlib
        _key = _hashlib.sha1(json.dumps(
            [list(overall_bbox), wanted_ccs, wanted_subtypes_list],
            sort_keys=True).encode()).hexdigest()[:12]
        pdir = CACHE_DIR / f"{cache_prefix}_{type_}_rgs" / release / _key
        pdir.mkdir(parents=True, exist_ok=True)
        items = stac_files_for_bboxes(release, theme, type_, [overall_bbox])
        p1_cols = (
            ["country", "subtype", "is_land", "bbox.xmin", "bbox.xmax", "bbox.ymin", "bbox.ymax"]
            if is_area
            else ["country", "subtype", "bbox.xmin", "bbox.xmax", "bbox.ymin", "bbox.ymax"]
        )
        p2_cols = (
            ["division_id", "region", "geometry", "names.primary", "names.common"]
            if is_area
            else ["id", "region", "population", "wikidata", "geometry", "names.primary", "names.common", "hierarchies"]
        )

        kept_paths: list[Path] = []
        geo_meta: dict[bytes, bytes] | None = None
        for item in items:
            size, meta, footer_bytes = get_parquet_meta(release, type_, item)
            if geo_meta is None:
                geo_meta = _geo_metadata_from_file(meta)
            col_names = [meta.row_group(0).column(i).path_in_schema for i in range(meta.num_columns)]
            col_idx = {n: i for i, n in enumerate(col_names)}

            cand_rgs: list[int] = []
            for rg_id in range(meta.num_row_groups):
                bb = _rg_bbox_stats(meta.row_group(rg_id), col_idx)
                if bb is None or _bbox_intersects(bb, overall_bbox):
                    cand_rgs.append(rg_id)

            print(f"[{cache_prefix}:{kind}] File {item['id']}: {len(cand_rgs)}/{meta.num_row_groups} candidate RGs", flush=True)
            todo_rgs: list[int] = []
            for rg_id in cand_rgs:
                rg_out = pdir / f"{item['id']}_rg{rg_id}.parquet"
                rg_empty = pdir / f"{item['id']}_rg{rg_id}.empty"
                if rg_out.exists():
                    kept_paths.append(rg_out)
                elif not rg_empty.exists():
                    todo_rgs.append(rg_id)

            stat_lock = threading.Lock()
            done_cnt = len(cand_rgs) - len(todo_rgs)
            tf_start = time.time()
            file_dl_start = total_dl

            def _process_div_rg(rg_id: int) -> Path | None:
                nonlocal total_dl, done_cnt
                rg_out = pdir / f"{item['id']}_rg{rg_id}.parquet"
                rg_empty = pdir / f"{item['id']}_rg{rg_id}.empty"
                tr = time.time()
                p1, b1 = read_rg_columns_parallel(item, size, meta, footer_bytes, rg_id, p1_cols)

                m = pc.and_(
                    pc.is_in(p1["country"], value_set=wanted_cc_set),
                    pc.is_in(p1["subtype"], value_set=wanted_st_set),
                )
                if is_area:
                    m = pc.and_(m, pc.fill_null(p1["is_land"], False))
                xmin = _struct_child(p1, "bbox", "xmin")
                xmax = _struct_child(p1, "bbox", "xmax")
                ymin = _struct_child(p1, "bbox", "ymin")
                ymax = _struct_child(p1, "bbox", "ymax")
                m_bb = pc.and_(
                    pc.and_(pc.greater_equal(xmax, overall_bbox[0]), pc.less_equal(xmin, overall_bbox[2])),
                    pc.and_(pc.greater_equal(ymax, overall_bbox[1]), pc.less_equal(ymin, overall_bbox[3])),
                )
                m = pc.and_(m, pc.fill_null(m_bb, False))
                hit_count = pc.sum(m.cast(pa.int64())).as_py() or 0
                if hit_count == 0:
                    rg_empty.write_text("", encoding="utf-8")
                    with stat_lock:
                        total_dl += b1
                        done_cnt += 1
                        if done_cnt % 10 == 0 or done_cnt == len(cand_rgs):
                            rate = (total_dl - file_dl_start) / max(0.1, time.time() - tf_start) / 1024.0
                            print(
                                f"[{cache_prefix}:{kind}]   {item['id']} {done_cnt}/{len(cand_rgs)} "
                                f"(skip, tot={total_dl/1e6:.1f} MB, {rate:.0f} KB/s)",
                                flush=True,
                            )
                    return None

                p2, b2 = read_rg_columns_parallel(item, size, meta, footer_bytes, rg_id, p2_cols)
                names_col = _assemble_names_struct(p2, p2)
                bbox_col = _assemble_bbox_struct(p1)
                if is_area:
                    full = pa.table({
                        "division_id": p2["division_id"],
                        "country": p1["country"],
                        "subtype": p1["subtype"],
                        "region": p2["region"],
                        "is_land": p1["is_land"],
                        "names": names_col,
                        "geometry": p2["geometry"],
                        "bbox": bbox_col,
                    })
                else:
                    full = pa.table({
                        "id": p2["id"],
                        "country": p1["country"],
                        "subtype": p1["subtype"],
                        "region": p2["region"],
                        "population": p2["population"],
                        "wikidata": p2["wikidata"],
                        "names": names_col,
                        "hierarchies": p2["hierarchies"],
                        "geometry": p2["geometry"],
                        "bbox": bbox_col,
                    })
                filtered = full.filter(m)
                _write_table_atomic(filtered, rg_out, geo_meta=geo_meta)
                with stat_lock:
                    total_dl += b1 + b2
                    done_cnt += 1
                    rate = (total_dl - file_dl_start) / max(0.1, time.time() - tf_start) / 1024.0
                    print(
                        f"[{cache_prefix}:{kind}]   {item['id']} {done_cnt}/{len(cand_rgs)} rg{rg_id}: "
                        f"{filtered.num_rows:,} rows, {(b1+b2)/1e6:.2f} MB in {time.time()-tr:.1f}s "
                        f"(tot={total_dl/1e6:.1f} MB, {rate:.0f} KB/s)",
                        flush=True,
                    )
                return rg_out

            if todo_rgs:
                with ThreadPoolExecutor(max_workers=min(DEFAULT_RG_CONCURRENCY, len(todo_rgs))) as rg_pool:
                    for fut in as_completed([rg_pool.submit(_process_div_rg, rg_id) for rg_id in todo_rgs]):
                        res_p = fut.result()
                        if res_p is not None:
                            kept_paths.append(res_p)

        if not kept_paths:
            raise RuntimeError(f"No matching rows found for {cache_prefix}:{kind}")

        # Merge cached RG parquets into one local GeoParquet preserving `geo` metadata!
        tables = [pq.read_table(p) for p in kept_paths]
        merged_tbl = pa.concat_tables(tables, promote_options="default")
        _write_table_atomic(merged_tbl, out_path, geo_meta=geo_meta)

        # Verify DuckDB recognizes geometry column as GEOMETRY (not BLOB)
        con = duckdb.connect()
        con.execute("INSTALL spatial; LOAD spatial;")
        gtype = con.execute(f"SELECT typeof(geometry) FROM read_parquet('{out_path.as_posix()}') LIMIT 1").fetchone()[0]
        counts = con.execute(
            f"SELECT country, COUNT(*) FROM read_parquet('{out_path.as_posix()}') GROUP BY country ORDER BY country"
        ).fetchall()
        con.close()
        if "GEOMETRY" not in str(gtype).upper():
            raise RuntimeError(f"{out_path} geometry column has wrong DuckDB type: {gtype!r}")
        print(f"[{cache_prefix}:{kind}] Wrote {out_path.name} ({merged_tbl.num_rows:,} rows, typeof(geometry)={gtype})", flush=True)
        print(f"[{cache_prefix}:{kind}] Counts: {dict(counts)}", flush=True)

    sidecar.write_text(
        json.dumps({"countries": wanted_ccs, "subtypes": wanted_subtypes_list, "release": release}, separators=(",", ":")),
        encoding="utf-8",
    )
    print(f"[{cache_prefix}] Division cache ready in {time.time() - t0:.1f}s ({total_dl/1e6:.1f} MB downloaded)", flush=True)
    return div_out, area_out


def local_division_cache_paths(
    release: str,
    overture_country: str | list[str],
    cache_prefix: str | None = None,
    required_subtypes: Iterable[str] | None = None,
) -> tuple[Path, Path] | None:
    """Return local (divisions, division_areas) cache paths covering overture_country & subtypes."""
    needed_ccs = set(overture_country) if isinstance(overture_country, list) else {str(overture_country)}
    needed_sts = set(required_subtypes) if required_subtypes is not None else {"locality", "localadmin", "county", "region"}

    if cache_prefix is not None:
        sidecars = [CACHE_DIR / f"{cache_prefix}_divisions_{release}.countries.json"]
    else:
        sidecars = sorted(CACHE_DIR.glob(f"*_divisions_{release}.countries.json"))

    suffix = f"_divisions_{release}.countries.json"
    for sidecar in sidecars:
        if not sidecar.exists() or not sidecar.name.endswith(suffix):
            continue
        pfx = sidecar.name[: -len(suffix)]
        div_out = CACHE_DIR / f"{pfx}_divisions_{release}.parquet"
        area_out = CACHE_DIR / f"{pfx}_division_areas_{release}.parquet"
        if not (div_out.exists() and area_out.exists()):
            continue
        meta_sc = json.loads(sidecar.read_text(encoding="utf-8"))
        have_ccs = set(meta_sc.get("countries", []))
        have_sts = set(meta_sc.get("subtypes", ["locality", "localadmin", "county", "region"]))
        if needed_ccs.issubset(have_ccs) and needed_sts.issubset(have_sts):
            return div_out, area_out
    return None


def _build_city_bbox_grid(city_bboxes: list[tuple[float, float, float, float]]) -> dict[tuple[int, int], list[tuple[float, float, float, float]]]:
    grid: dict[tuple[int, int], list[tuple[float, float, float, float]]] = defaultdict(list)
    for x1, y1, x2, y2 in city_bboxes:
        gx1, gx2 = math.floor(x1), math.floor(x2)
        gy1, gy2 = math.floor(y1), math.floor(y2)
        for gx in range(gx1, gx2 + 1):
            for gy in range(gy1, gy2 + 1):
                grid[(gx, gy)].append((x1, y1, x2, y2))
    return grid


def _mask_points_in_city_bboxes(
    mid_lon: np.ndarray,
    mid_lat: np.ndarray,
    grid: dict[tuple[int, int], list[tuple[float, float, float, float]]],
) -> bool:
    """Return True if at least one (mid_lon, mid_lat) lies inside any bbox in grid."""
    if len(mid_lon) == 0:
        return False
    gx = np.floor(mid_lon).astype(np.int32)
    gy = np.floor(mid_lat).astype(np.int32)
    # Group row indices by unique occupied 1-degree cell for fast lookup
    cell_keys = ((gx.astype(np.int64) + 1000) << 16) | (gy.astype(np.int64) + 1000)
    uniq_cells = np.unique(cell_keys)
    for ck in uniq_cells:
        cx = int(ck >> 16) - 1000
        cy = int(ck & 0xFFFF) - 1000
        bbs = grid.get((cx, cy))
        if not bbs:
            continue
        idx = np.nonzero(cell_keys == ck)[0]
        lons = mid_lon[idx]
        lats = mid_lat[idx]
        for x1, y1, x2, y2 in bbs:
            if np.any((lons >= x1) & (lons <= x2) & (lats >= y1) & (lats <= y2)):
                return True
    return False


def fetch_segments_for_cities(
    release: str,
    city_bboxes: list[tuple[float, float, float, float]],
    road_bboxes: list[list[float]],
    label: str = "",
    workers: int = DEFAULT_WORKERS,
) -> list[Path]:
    """Two-pass pruned, resumable fetch of Overture segment RGs overlapping city_bboxes.

    Caches every row group containing >=1 named urban road under `.cache/overture_seg_rgs/{release}/`
    (keeping ALL named urban road rows in that RG so overlapping countries share caches losslessly).
    Empty RGs get a `.empty` sentinel marker so they are never re-scanned.
    """
    if not city_bboxes:
        return []
    # Clip city bboxes to road_bboxes (e.g. avoid pulling South China Sea RGs for TW-KHH Spratly islands)
    clipped_cities: list[tuple[float, float, float, float]] = []
    for cx1, cy1, cx2, cy2 in city_bboxes:
        for rx1, ry1, rx2, ry2 in road_bboxes:
            ix1, iy1 = max(cx1, rx1 - 0.1), max(cy1, ry1 - 0.1)
            ix2, iy2 = min(cx2, rx2 + 0.1), min(cy2, ry2 + 0.1)
            if ix1 <= ix2 and iy1 <= iy2:
                clipped_cities.append((ix1, iy1, ix2, iy2))
    if not clipped_cities:
        return []
    city_bboxes = clipped_cities
    seg_dir = CACHE_DIR / "overture_seg_rgs" / release
    seg_dir.mkdir(parents=True, exist_ok=True)
    items = stac_files_for_bboxes(release, "transportation", "segment", road_bboxes)
    city_grid = _build_city_bbox_grid(city_bboxes)

    # First collect all candidate (item, size, meta, footer_bytes, rg_id)
    candidates: list[tuple[dict[str, Any], int, pq.FileMetaData, bytes, int]] = []
    cached_paths: list[Path] = []
    geo_meta: dict[bytes, bytes] | None = None
    for item in items:
        size, meta, footer_bytes = get_parquet_meta(release, "segment", item, workers=workers)
        if geo_meta is None:
            geo_meta = _geo_metadata_from_file(meta)
        col_names = [meta.row_group(0).column(i).path_in_schema for i in range(meta.num_columns)]
        col_idx = {n: i for i, n in enumerate(col_names)}
        for rg_id in range(meta.num_row_groups):
            bb = _rg_bbox_stats(meta.row_group(rg_id), col_idx)
            if bb is None:
                hit = True
            else:
                # Only test city bboxes overlapping this RG bbox
                hit = any(_bbox_intersects(bb, cb) for cb in city_bboxes)
            if not hit:
                continue
            rg_out = seg_dir / f"{item['id']}_rg{rg_id}.parquet"
            rg_empty = seg_dir / f"{item['id']}_rg{rg_id}.empty"
            if rg_out.exists():
                cached_paths.append(rg_out)
            elif not rg_empty.exists():
                candidates.append((item, size, meta, footer_bytes, rg_id))

    if not candidates:
        if cached_paths:
            print(f"[{label}] Reusing {len(cached_paths)} cached segment RGs (0 B downloaded)", flush=True)
        return cached_paths

    print(
        f"[{label}] Segment fetch: {len(cached_paths)} cached, {len(candidates)} candidate RGs across {len(items)} STAC files",
        flush=True,
    )
    p1_cols = ["subtype", "class", "bbox.xmin", "bbox.xmax", "bbox.ymin", "bbox.ymax", "names.primary"]
    p2_cols = ["geometry", "access_restrictions", "names.common"]
    urban_cls_arr = pa.array(sorted(URBAN_CLASSES_SET), type=pa.string())

    t0 = time.time()
    total_dl = 0
    done_cnt = 0
    stat_lock = threading.Lock()

    def _process_seg_rg(cand: tuple[dict[str, Any], int, pq.FileMetaData, bytes, int]) -> Path | None:
        nonlocal total_dl, done_cnt
        item, size, meta, footer_bytes, rg_id = cand
        tr = time.time()
        rg_out = seg_dir / f"{item['id']}_rg{rg_id}.parquet"
        rg_empty = seg_dir / f"{item['id']}_rg{rg_id}.empty"

        p1, b1 = read_rg_columns_parallel(item, size, meta, footer_bytes, rg_id, p1_cols, workers=workers)

        primary = _struct_child(p1, "names", "primary")
        m_road = pc.and_(
            pc.equal(p1["subtype"], "road"),
            pc.and_(
                pc.is_valid(primary),
                pc.is_in(p1["class"], value_set=urban_cls_arr),
            ),
        )
        m_road = pc.fill_null(m_road, False)
        n_urban = pc.sum(m_road.cast(pa.int64())).as_py() or 0
        if n_urban == 0:
            rg_empty.write_text("", encoding="utf-8")
            with stat_lock:
                total_dl += b1
                done_cnt += 1
                dt_tot = max(0.1, time.time() - t0)
                eta = (dt_tot / done_cnt) * (len(candidates) - done_cnt)
                rate = total_dl / dt_tot / 1024.0
                print(
                    f"[{label}] Seg RG {done_cnt}/{len(candidates)} ({item['id']} rg{rg_id}): empty-urban "
                    f"{b1/1e6:.2f} MB | tot={total_dl/1e6:.1f} MB ({rate:.0f} KB/s) | ETA {eta/60:.1f}m",
                    flush=True,
                )
            return None

        xmin_a = _struct_child(p1, "bbox", "xmin").filter(m_road).to_numpy(zero_copy_only=False).astype(np.float64)
        xmax_a = _struct_child(p1, "bbox", "xmax").filter(m_road).to_numpy(zero_copy_only=False).astype(np.float64)
        ymin_a = _struct_child(p1, "bbox", "ymin").filter(m_road).to_numpy(zero_copy_only=False).astype(np.float64)
        ymax_a = _struct_child(p1, "bbox", "ymax").filter(m_road).to_numpy(zero_copy_only=False).astype(np.float64)
        mid_lon = (xmin_a + xmax_a) * 0.5
        mid_lat = (ymin_a + ymax_a) * 0.5

        if not _mask_points_in_city_bboxes(mid_lon, mid_lat, city_grid):
            with stat_lock:
                total_dl += b1
                done_cnt += 1
                dt_tot = max(0.1, time.time() - t0)
                eta = (dt_tot / done_cnt) * (len(candidates) - done_cnt)
                rate = total_dl / dt_tot / 1024.0
                print(
                    f"[{label}] Seg RG {done_cnt}/{len(candidates)} ({item['id']} rg{rg_id}): no-city-hit "
                    f"{b1/1e6:.2f} MB | tot={total_dl/1e6:.1f} MB ({rate:.0f} KB/s) | ETA {eta/60:.1f}m",
                    flush=True,
                )
            return None

        p2, b2 = read_rg_columns_parallel(item, size, meta, footer_bytes, rg_id, p2_cols, workers=workers)
        names_col = _assemble_names_struct(p1, p2)
        bbox_col = _assemble_bbox_struct(p1)
        full = pa.table({
            "subtype": p1["subtype"],
            "class": p1["class"],
            "names": names_col,
            "access_restrictions": p2["access_restrictions"],
            "geometry": p2["geometry"],
            "bbox": bbox_col,
        })
        filtered = full.filter(m_road)
        _write_table_atomic(filtered, rg_out, geo_meta=_geo_metadata_from_file(meta) or geo_meta)
        with stat_lock:
            total_dl += b1 + b2
            done_cnt += 1
            dt_tot = max(0.1, time.time() - t0)
            eta = (dt_tot / done_cnt) * (len(candidates) - done_cnt)
            rate = total_dl / dt_tot / 1024.0
            print(
                f"[{label}] Seg RG {done_cnt}/{len(candidates)} ({item['id']} rg{rg_id}): "
                f"{filtered.num_rows:,} roads, {(b1+b2)/1e6:.2f} MB in {time.time()-tr:.1f}s "
                f"| tot={total_dl/1e6:.1f} MB ({rate:.0f} KB/s) | ETA {eta/60:.1f}m",
                flush=True,
            )
        return rg_out

    with ThreadPoolExecutor(max_workers=min(DEFAULT_RG_CONCURRENCY, len(candidates))) as rg_pool:
        for fut in as_completed([rg_pool.submit(_process_seg_rg, c) for c in candidates]):
            res_p = fut.result()
            if res_p is not None:
                cached_paths.append(res_p)

    return cached_paths


def fetch_building_centroids(
    release: str,
    boxes: list[tuple[float, float, float, float]],
    label: str = "",
) -> tuple[np.ndarray, np.ndarray, int]:
    """Fetch Overture building bbox centroids near ``boxes`` (#8 fallback).

    Only bbox columns are read; row groups are pruned by overlap with the
    boxes and cached as centroid Parquet under
    ``.cache/overture_bldg_rgs/{release}/`` so neighbouring countries
    share downloads. Returns (lon, lat, bytes_downloaded); points are
    unfiltered within fetched row groups — the caller assigns them to
    city polygons.
    """
    if not boxes:
        return np.empty(0), np.empty(0), 0
    rg_dir = CACHE_DIR / "overture_bldg_rgs" / release
    rg_dir.mkdir(parents=True, exist_ok=True)
    items = stac_files_for_bboxes(release, "buildings", "building", boxes)

    todo: list[tuple[dict[str, Any], int, pq.FileMetaData, bytes, int, Path]] = []
    cached: list[Path] = []
    for it in items:
        size, meta, footer = get_parquet_meta(release, "building", it)
        cols = [meta.row_group(0).column(i).path_in_schema
                for i in range(meta.num_columns)]
        idx = {n: i for i, n in enumerate(cols)}
        for rg in range(meta.num_row_groups):
            b = _rg_bbox_stats(meta.row_group(rg), idx)
            if b and not any(_bbox_intersects(b, x) for x in boxes):
                continue
            rg_out = rg_dir / f"{it['id']}_rg{rg}.parquet"
            if rg_out.exists():
                cached.append(rg_out)
            else:
                todo.append((it, size, meta, footer, rg, rg_out))
    print(f"[{label}] buildings: {len(cached)} cached RGs, "
          f"{len(todo)} to fetch", flush=True)

    downloaded = 0
    lock = threading.Lock()

    def _fetch(cand) -> Path:
        nonlocal downloaded
        it, size, meta, footer, rg, rg_out = cand
        if rg_out.exists():  # another worker/country fetched it meanwhile
            return rg_out
        tbl, nbytes = read_rg_columns_parallel(
            it, size, meta, footer, rg,
            ["bbox.xmin", "bbox.xmax", "bbox.ymin", "bbox.ymax"])
        b = tbl.column("bbox").combine_chunks()
        lon = ((b.field("xmin").to_numpy(zero_copy_only=False)
                + b.field("xmax").to_numpy(zero_copy_only=False)) / 2.0)
        lat = ((b.field("ymin").to_numpy(zero_copy_only=False)
                + b.field("ymax").to_numpy(zero_copy_only=False)) / 2.0)
        _write_table_atomic(
            pa.table({"lon": lon.astype(np.float32),
                      "lat": lat.astype(np.float32)}), rg_out)
        with lock:
            downloaded += nbytes
        return rg_out

    paths = list(cached)
    if todo:
        with ThreadPoolExecutor(max_workers=min(DEFAULT_RG_CONCURRENCY,
                                                len(todo))) as pool:
            for fut in as_completed([pool.submit(_fetch, c) for c in todo]):
                paths.append(fut.result())

    # Preallocate float32: dense countries return >100M centroids and
    # float64 copies OOM the extraction worker.
    total = sum(pq.ParquetFile(p).metadata.num_rows for p in paths)
    if not total:
        return np.empty(0), np.empty(0), downloaded
    lon = np.empty(total, dtype=np.float32)
    lat = np.empty(total, dtype=np.float32)
    pos = 0
    for p in paths:
        t = pq.read_table(p, columns=["lon", "lat"])
        n = t.num_rows
        lon[pos:pos + n] = t.column("lon").to_numpy(zero_copy_only=False)
        lat[pos:pos + n] = t.column("lat").to_numpy(zero_copy_only=False)
        pos += n
    print(f"[{label}] buildings fetched: {len(lon):,} centroids, "
          f"{downloaded/1e6:.0f} MB downloaded", flush=True)
    return lon, lat, downloaded
