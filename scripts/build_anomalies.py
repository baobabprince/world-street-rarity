#!/usr/bin/env python3
"""Build data/anomalies.json for the Anomalies & Commemoration Prestige dashboard tab.

Combines:
1. Per-street Overture lengths (dual-carriageway corrected) + Microsoft ML aerial road
   widths (`WidthMeters`) matched at segment level inside city boundaries (IL, IT, BY).
2. Six-country structural length divide (IL, BY, ES, IT, FI, NO) contrasting political/state
   corridors against cultural, women's, and mythological streets.
3. Cross-border super-clichés across all 44 countries from `data/search/*.json`.
4. Before/after audit of the 250m-cell Bing Maps satellite-CNN hallucination filter in
   `scripts/enrich_road_width.py` (Finland vs clean controls).
"""
from __future__ import annotations

import argparse
from collections import defaultdict
from datetime import datetime, timezone
import json
import math
from pathlib import Path
import sys
import time
from typing import Any

import duckdb
import numpy as np
import pandas as pd

SCRIPT_DIR = Path(__file__).resolve().parent
ROOT = SCRIPT_DIR.parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from enrich_road_width import ISO2_TO_MS_CODES, MS_BASE_URL, audit_rural_wide_outliers  # noqa: E402
from extract_overture import ONEWAY_EXPR, URBAN_ROAD_CLASSES  # noqa: E402
from normalize import (  # noqa: E402
    load_lang_rules,
    normalize_street_with_tags,
    resolve_country_lang_tags,
)

CACHE_DIR = ROOT / ".cache"
STREET_WIDTHS_DIR = CACHE_DIR / "street_widths"
DATA_DIR = ROOT / "data"
CONFIG_PATH = ROOT / "config" / "countries.json"
ANOMALIES_PATH = DATA_DIR / "anomalies.json"

MIN_WIDTH_M = 3.0
MAX_WIDTH_M = 45.0

# Curated category definitions per deep-dive country
COUNTRY_META: dict[str, dict[str, Any]] = {
    "IL": {
        "name": "Israel",
        "description": (
            "66 Israeli cities (>10k pop): prime ministers & founders dominate multi-lane arterials "
            "while women, poets, halakhic sages & underground martyrs occupy short residential lanes."
        ),
        "categories": [
            {"id": "leaders", "label": "PMs & Founders", "color": "#3b82f6"},
            {"id": "women", "label": "Commemorated Women", "color": "#f43f5e"},
            {"id": "culture", "label": "Poets, Writers & Rabbis", "color": "#10b981"},
            {"id": "military", "label": "Military & Underground", "color": "#f59e0b"},
            {"id": "nature", "label": "Nature, Cities & Squares", "color": "#a855f7"},
        ],
    },
    "IT": {
        "name": "Italy",
        "description": (
            "1,211 Italian municipalities: Renaissance poets, Baroque composers, philosophers & pioneering women "
            "sit on tight <180m neighborhood vias, dwarfed by postwar politicians, kings & Via JFK."
        ),
        "categories": [
            {"id": "politicians", "label": "Statesmen & Icons", "color": "#3b82f6"},
            {"id": "women", "label": "Commemorated Women", "color": "#f43f5e"},
            {"id": "culture", "label": "Composers, Poets & Science", "color": "#10b981"},
            {"id": "martyrs", "label": "Heroes, Martyrs & Civic", "color": "#f59e0b"},
            {"id": "landmarks", "label": "National Boulevards", "color": "#a855f7"},
        ],
    },
    "BY": {
        "name": "Belarus",
        "description": (
            "83 Belarusian cities: Europe's starkest ideological gulf—Lenin, Soviet St & Karl Marx command "
            "1.1–1.9km +11–12m wide arterials while Chekhov, Tolstoy & Lomonosov sit 3–5× shorter."
        ),
        "categories": [
            {"id": "soviet", "label": "Soviet Ideology", "color": "#3b82f6"},
            {"id": "literature", "label": "Writers & Scientists", "color": "#10b981"},
            {"id": "civic", "label": "Civic & Transit", "color": "#f59e0b"},
            {"id": "alleys", "label": "Alleys (Pereulok)", "color": "#f43f5e"},
        ],
    },
}

# Curated recurring commemorations: (display_label, en_label, cat, exact_or_suffix_patterns, highlight, note)
IL_CURATED: list[tuple[str, str, str, list[str], bool, str]] = [
    ("יצחק רבין", "Yitzhak Rabin", "leaders", ["יצחק רבין", "רבין"], True, "Widest & longest major leader arterial"),
    ("אריאל שרון", "Ariel Sharon", "leaders", ["אריאל שרון", "שרון"], True, "New outer ring avenues (+4.45m wider than city)"),
    ("מנחם בגין", "Menachem Begin", "leaders", ["מנחם בגין", "בגין"], True, "4.49× median street length"),
    ("דוד בן גוריון", "David Ben-Gurion", "leaders", ["דוד בן גוריון", "בן גוריון", "שדרות דוד בן גוריון"], True, "4.65× median street length, 73% arterial"),
    ("חיים ויצמן", "Chaim Weizmann", "leaders", ["ויצמן", "חיים ויצמן"], True, "Central founding boulevard in 36/66 cities"),
    ("הרצל", "Theodor Herzl", "leaders", ["הרצל", "בנימין זאב הרצל", "תיאודור הרצל"], True, "Found in 42/66 cities; historic spine"),
    ("ז'בוטינסקי", "Ze'ev Jabotinsky", "leaders", ["ז'בוטינסקי", "זאב ז'בוטינסקי"], False, ""),
    ("יצחק שמיר", "Yitzhak Shamir", "leaders", ["יצחק שמיר", "שמיר"], False, ""),
    ("לוי אשכול", "Levi Eshkol", "leaders", ["לוי אשכול", "אשכול"], False, ""),
    ("משה שרת", "Moshe Sharett", "leaders", ["משה שרת", "שרת"], False, ""),
    ("ארלוזורוב", "Chaim Arlosoroff", "leaders", ["ארלוזורוב", "חיים ארלוזורוב"], True, "Long (691m) yet narrower than city median (-0.33m)"),
    ("שמעון פרס", "Shimon Peres", "leaders", ["שמעון פרס", "פרס"], True, "Recent naming: spans huge ring roads & tiny segments"),
    ("יצחק בן צבי", "Yitzhak Ben-Zvi", "leaders", ["יצחק בן צבי", "בן צבי"], False, ""),
    ("דוד רמז", "David Remez", "leaders", ["דוד רמז"], False, ""),
    ("משה סנה", "Moshe Sneh", "leaders", ["משה סנה"], False, ""),
    ("גולדה מאיר", "Golda Meir", "women", ["גולדה מאיר", "גולדה"], True, "Shortest pre-1990 PM; only wide female leader avenue"),
    ("חנה סנש", "Hannah Szenes", "women", ["חנה סנש"], True, "In half of IL cities (33), yet 200m & 5% arterial"),
    ("נעמי שמר", "Naomi Shemer", "women", ["נעמי שמר"], True, "Post-2004 commemoration in newer, wider suburbs"),
    ("לאה גולדברג", "Leah Goldberg", "women", ["לאה גולדברג"], True, "21 cities, 177m median, 5% arterial"),
    ("רחל המשוררת", "Rachel the Poetess", "women", ["רחל המשוררת", "רחל"], True, "As plain 'Rachel': 165m & 12.08m wide"),
    ("דבורה הנביאה", "Deborah", "women", ["דבורה הנביאה", "דבורה"], False, ""),
    ("אסתר המלכה", "Queen Esther", "women", ["אסתר המלכה", "אסתר"], True, "193m & 0% arterial vs King David 523m"),
    ("מרים", "Miriam", "women", ["מרים", "מרים הנביאה", "מרים החשמונאית"], False, "0% arterial across 18 cities"),
    ("שושנה דמארי", "Shoshana Damari", "women", ["שושנה דמארי"], False, ""),
    ("אנה פרנק", "Anne Frank", "women", ["אנה פרנק"], False, ""),
    ("שרה אהרונסון", "Sarah Aaronsohn", "women", ["שרה אהרונסון"], True, "9 cities, 190m & 12.12m (-1.02m vs city)"),
    ("עפרה חזה", "Ofra Haza", "women", ["עפרה חזה"], True, "153m short residential streets, 0% arterial"),
    ("ברוריה", "Bruria", "women", ["ברוריה"], False, ""),
    ("יפה ירקוני", "Yaffa Yarkoni", "women", ["יפה ירקוני"], False, "323m long yet 12.07m narrow (-1.01m vs city)"),
    ("חיים נחמן ביאליק", "H.N. Bialik", "culture", ["ביאליק", "חיים נחמן ביאליק"], True, "National poet outlier: 513m long"),
    ("יהודה הלוי", "Yehuda Halevi", "culture", ["יהודה הלוי"], False, ""),
    ("ש\"י עגנון", "S.Y. Agnon", "culture", ["ש\"י עגנון", "עגנון"], False, ""),
    ("אבן גבירול", "Ibn Gabirol", "culture", ["אבן גבירול", "שלמה אבן גבירול"], True, "Highest length variance in IL (63m to 9.2km)"),
    ("אחד העם", "Ahad Ha'am", "culture", ["אחד העם"], False, ""),
    ("ברנר", "Y.H. Brenner", "culture", ["ברנר", "יוסף חיים ברנר"], False, ""),
    ("שלום עליכם", "Sholem Aleichem", "culture", ["שלום עליכם"], False, ""),
    ("יאנוש קורצ'אק", "Janusz Korczak", "culture", ["יאנוש קורצ'אק", "קורצ'אק"], True, "15 cities, 226m, 12.24m wide & 0% arterial"),
    ("יל\"ג", "Y.L. Gordon (YLG)", "culture", ["יל\"ג"], False, ""),
    ("הרב עובדיה יוסף", "Rabbi Ovadia Yosef", "culture", ["הרב עובדיה יוסף", "עובדיה יוסף"], True, "Post-2013: 728m, 44% arterial"),
    ("רש\"י", "Rashi", "culture", ["רש\"י"], False, ""),
    ("הרב קוק", "Rabbi Kook", "culture", ["הרב קוק", "קוק"], False, ""),
    ("רמח\"ל", "Ramchal", "culture", ["רמח\"ל"], True, "12 cities, 121m (0.49×) & -0.88m narrower"),
    ("רבנו תם", "Rabbeinu Tam", "culture", ["רבנו תם"], True, "Narrowest recurring figure (11.19m, -1.35m)"),
    ("יוסף קארו", "Yosef Karo", "culture", ["יוסף קארו"], False, "297m yet 12.05m (-1.08m vs city)"),
    ("אילן רמון", "Ilan Ramon", "military", ["אילן רמון"], False, "Modern outer avenues (16.91m wide, +3.72m)"),
    ("משה דיין", "Moshe Dayan", "military", ["משה דיין"], True, "20 cities, 592m, 15.67m wide, 67% arterial"),
    ("יגאל אלון", "Yigal Allon", "military", ["יגאל אלון"], False, "669m, 15.36m wide (+2.76m)"),
    ("ששת הימים", "Six-Day War", "military", ["ששת הימים"], False, ""),
    ("ההגנה", "Haganah", "military", ["ההגנה"], False, ""),
    ("הפלמ\"ח", "Palmach", "military", ["הפלמ\"ח"], False, ""),
    ("טרומפלדור", "Trumpeldor", "military", ["טרומפלדור", "יוסף טרומפלדור"], False, ""),
    ("מורדי הגטאות", "Ghetto Fighters", "military", ["מורדי הגטאות"], True, "395m yet narrow (12.39m, -0.75m)"),
    ("אלי כהן", "Eli Cohen", "military", ["אלי כהן"], False, "24 cities, -0.66m narrow"),
    ("מצדה", "Masada", "military", ["מצדה"], True, "25 cities, short (177m) & 4% arterial"),
    ("סטרומה", "Struma", "military", ["סטרומה"], True, "22 cities, 182m residential lanes"),
    ("ניל\"י", "NILI Underground", "military", ["ניל\"י"], True, "22 cities, 149m (0.54×), 12.03m, 3% arterial"),
    ("מרדכי מקלף", "Mordechai Maklef", "military", ["מרדכי מקלף"], False, "3rd IDF Chief of Staff: 152m (vs Dayan 592m)"),
    ("ירושלים", "Jerusalem", "nature", ["ירושלים"], True, "39 cities, 1,110m (4.54×) & 17.72m wide"),
    ("כיכר השוטר", "HaShoter Square", "nature", ["השוטר"], True, "Short-wide paradox: 84m long yet 18.76m wide (100% art)"),
    ("כיכר רוטרי", "Rotary Square", "nature", ["רוטרי"], True, "Short-wide roundabout: 82m long yet 15.83m wide"),
    ("התאנה", "Fig Tree", "nature", ["התאנה", "תאנה"], False, ""),
    ("סביון", "Savyon", "nature", ["סביון", "הסביון"], True, "30 cities, 153m short & 12.30m narrow"),
    ("הרקפת", "Cyclamen", "nature", ["הרקפת", "רקפת"], False, ""),
    ("יערה", "Honeysuckle", "nature", ["יערה"], False, "17 cities, 125m (0.39×)"),
    ("עין גדי", "Ein Gedi", "nature", ["עין גדי"], True, "15 cities, 156m, 12.18m (-1.02m), 0% art"),
    ("כנרת", "Kinneret", "nature", ["כנרת"], True, "19 cities, 11.61m (-1.06m vs city)"),
    ("צפת", "Safed", "nature", ["צפת"], True, "116m (vs Jerusalem 1,110m — 10× shorter)"),
]

IT_CURATED: list[tuple[str, str, str, list[str], bool, str]] = [
    ("Via Nazionale", "Via Nazionale", "landmarks", ["nazionale"], True, "75.7% arterial highways; 5.67× city median length"),
    ("Viale Europa", "Viale Europa", "landmarks", ["europa"], True, "523 cities, 52.6% Corso/Viale"),
    ("Corso Italia", "Corso Italia", "landmarks", ["italia"], False, "364 cities, 56.8% Corso/Viale"),
    ("Via Roma", "Via Roma", "landmarks", ["roma"], True, "1,009 cities, +0.53m wider, 36% arterial"),
    ("Corso Vittorio Emanuele", "Corso Vittorio Emanuele", "politicians", ["vittorio emanuele"], True, "Royal boulevard (47.8% Corso/Viale)"),
    ("Via Aldo Moro", "Via Aldo Moro", "politicians", ["aldo moro"], True, "658 cities, +0.88m wider than city"),
    ("Via Sandro Pertini", "Via Sandro Pertini", "politicians", ["sandro pertini"], False, ""),
    ("Via Alcide De Gasperi", "Via Alcide De Gasperi", "politicians", ["alcide de gasperi"], False, ""),
    ("Via Guglielmo Marconi", "Via Guglielmo Marconi", "culture", ["guglielmo marconi"], False, "880 cities, 290m & +0.40m wider"),
    ("Via Giacomo Matteotti", "Via Giacomo Matteotti", "politicians", ["giacomo matteotti"], True, "837 cities, 279m"),
    ("Via John Fitzgerald Kennedy", "Via JFK", "politicians", ["john fitzgerald kennedy"], True, "In 263 Italian cities — wider (+0.83m) than Dante/Verdi"),
    ("Via Generale Dalla Chiesa", "Via Dalla Chiesa", "politicians", ["generale carlo alberto dalla chiesa"], False, "+1.12m wider than city median"),
    ("Via Giuseppe Garibaldi", "Via Garibaldi", "politicians", ["giuseppe garibaldi"], True, "895 cities (285m, 16% Corso/Viale)"),
    ("Via Giuseppe Mazzini", "Via Mazzini", "politicians", ["giuseppe mazzini"], False, ""),
    ("Via Antonio Gramsci", "Via Gramsci", "politicians", ["antonio gramsci"], False, ""),
    ("Via Cristoforo Colombo", "Via Cristoforo Colombo", "martyrs", ["cristoforo colombo"], False, ""),
    ("Via Dante Alighieri", "Via Dante Alighieri", "culture", ["dante alighieri"], True, "784 cities, 287m"),
    ("Via Leonardo da Vinci", "Via Leonardo da Vinci", "culture", ["leonardo da vinci"], True, "691 cities, 273m"),
    ("Via Michelangelo Buonarroti", "Via Michelangelo", "culture", ["michelangelo buonarroti"], False, ""),
    ("Via Galileo Galilei", "Via Galileo Galilei", "culture", ["galileo galilei"], False, ""),
    ("Via Alessandro Manzoni", "Via Manzoni", "culture", ["alessandro manzoni"], False, ""),
    ("Via Giuseppe Verdi", "Via Giuseppe Verdi", "culture", ["giuseppe verdi"], False, ""),
    ("Via Giacomo Puccini", "Via Puccini", "culture", ["giacomo puccini"], False, ""),
    ("Via Vincenzo Bellini", "Via Bellini", "culture", ["vincenzo bellini"], False, "505 cities, 180m residential streets (3.6% art)"),
    ("Via Ugo Foscolo", "Via Foscolo", "culture", ["ugo foscolo"], False, ""),
    ("Via Giordano Bruno", "Via Giordano Bruno", "culture", ["giordano bruno"], True, "236 cities, 167m, -0.26m narrower, 5.4% art"),
    ("Via Antonio Vivaldi", "Via Antonio Vivaldi", "culture", ["antonio vivaldi"], True, "313 cities, 169m (0.77×), 2.8% arterial"),
    ("Via Torquato Tasso", "Via Torquato Tasso", "culture", ["torquato tasso"], True, "371 cities, 156m (0.75×), 2.3% arterial"),
    ("Via Cesare Beccaria", "Via Cesare Beccaria", "culture", ["cesare beccaria"], True, "139 cities, 144m (0.75×), 3.9% arterial"),
    ("Via Italo Calvino", "Via Italo Calvino", "culture", ["italo calvino"], False, "72 cities, 178m (0.70×), 1.2% art"),
    ("Via Tito Speri", "Via Tito Speri", "martyrs", ["tito speri"], True, "151 cities, 140m (0.66×), -0.44m narrower"),
    ("Via Don Minzoni", "Via Don Minzoni", "martyrs", ["don minzoni"], True, "155 cities, 174m (0.69×)"),
    ("Via Donatori di Sangue", "Via Donatori di Sangue (Blood Donors)", "martyrs", ["donatori di sangue"], True, "103 cities, 183m, often small piazzas"),
    ("Via Giovanni Falcone", "Via Giovanni Falcone", "martyrs", ["giovanni falcone"], False, ""),
    ("Via Paolo Borsellino", "Via Paolo Borsellino", "martyrs", ["paolo borsellino"], False, "267 cities, +0.53m wider yet 218m (recent)"),
    ("Via Tina Anselmi", "Via Tina Anselmi (1st Female Minister)", "women", ["tina anselmi"], True, "Shortest & narrowest IT figure (0.59×, -0.77m)"),
    ("Via Maria Montessori", "Via Maria Montessori", "women", ["maria montessori"], True, "193 cities, 187m (0.83×), 1.6% arterial"),
    ("Via Ada Negri", "Via Ada Negri", "women", ["ada negri"], True, "142 cities, 166m (0.77×), 1.9% arterial"),
    ("Via Grazia Deledda", "Via Grazia Deledda (Nobel Laureate)", "women", ["grazia deledda"], False, "315 cities, 187m, 2.8% arterial"),
    ("Via Anna Frank", "Via Anna Frank", "women", ["anna frank"], False, ""),
    ("Via Marie Curie", "Via Marie Curie", "women", ["marie curie"], True, "54 cities, 0.0% arterial"),
    ("Via Rita Levi Montalcini", "Via Rita Levi-Montalcini", "women", ["rita levi montalcini"], False, ""),
    ("Via Alda Merini", "Via Alda Merini", "women", ["alda merini"], True, "26 cities, 165m (0.72×), 3.8% arterial"),
]

BY_CURATED: list[tuple[str, str, str, list[str], bool, str]] = [
    ("вуліца Леніна", "Lenin St", "soviet", ["lenina"], True, "44/83 cities: 1,899m long (3.55×) & 12.34m (+2.54m) wide"),
    ("Ленінская вуліца", "Leninskaya St", "soviet", ["leninskaja"], True, "1,575m long, +2.35m wider, 64% art"),
    ("Савецкая вуліца", "Soviet St", "soviet", ["saveckaja"], True, "65/83 cities: 1,840m (3.89×) & +1.93m wide"),
    ("вуліца Карла Маркса", "Karl Marx St", "soviet", ["karla marksa"], True, "37 cities: 1,142m & +1.76m wide"),
    ("Чырвонаармейская вуліца", "Red Army St", "soviet", ["cyrvonaarmejskaja"], True, "50 cities: 1,072m & +0.96m wide"),
    ("Кастрычніцкая вуліца", "October Revolution St", "soviet", ["kastrycnickaja"], False, ""),
    ("Першамайская вуліца", "May Day St", "soviet", ["persamajskaja"], False, ""),
    ("вуліца 17 Верасня", "Sept 17th St", "soviet", ["17 verasnja"], False, ""),
    ("вуліца Свярдлова", "Sverdlov St", "soviet", ["svjardlova"], False, ""),
    ("вуліца Куйбышава", "Kuibyshev St", "soviet", ["kujbysava"], False, ""),
    ("вуліца Максіма Горкага", "Maxim Gorky St", "literature", ["maksima gorkaga"], True, "Soviet-approved writer exception: 822m"),
    ("вуліца Гогаля", "Gogol St", "literature", ["gogalja"], False, ""),
    ("вуліца Лермантава", "Lermontov St", "literature", ["lermantava"], True, "41 cities: 441m, 9.47m, 1% arterial"),
    ("вуліца Маякоўскага", "Mayakovsky St", "literature", ["majakouskaga"], False, ""),
    ("вуліца Ламаносава", "Lomonosov St (Science)", "literature", ["lamanosava"], True, "24 cities: 391m (0.79×) & 9.29m (-0.35m)"),
    ("вуліца Талстога", "Tolstoy St", "literature", ["talstoga"], True, "25 cities: 378m & 9.52m (-0.13m)"),
    ("вуліца Чэхава", "Chekhov St", "literature", ["cehava"], True, "28 cities: 339m (0.68×) — 5.6× shorter than Lenin"),
    ("Заводская вуліца", "Factory St", "civic", ["zavodskaja"], False, ""),
    ("Вакзальная вуліца", "Station St", "civic", ["vakzalnaja"], False, ""),
    ("Чыгуначная вуліца", "Railway St", "civic", ["cygunacnaja"], False, ""),
    ("Цэнтральная вуліца", "Central St", "civic", ["centralnaja"], True, "917m, 10.50m"),
    ("Савецкі завулак", "Soviet Alley", "alleys", ["savecki"], True, "Compare Soviet St (1,840m) vs Soviet Alley (224m)"),
    ("Садовы завулак", "Garden Alley", "alleys", ["sadovy"], False, ""),
    ("Школьны завулак", "School Alley", "alleys", ["skolny"], True, "Shortest recurring name: 189m (0.37×)"),
    ("Лугавы завулак", "Meadow Alley", "alleys", ["lugavy"], False, ""),
    ("Лясны завулак", "Forest Alley", "alleys", ["ljasny"], False, ""),
]

# Pre-cleanup Finland CNN artifact benchmark values verified on drop 2025.04.28
FI_BEFORE_AUDIT: dict[str, dict[str, Any]] = {
    "Kajaani": {
        "note": "Heavy Bing CNN polygon-grid hallucination over snow/forest (54.4% segs >22m & median len 11m)",
        "before_segs": 334065, "before_mean_w": 14.98, "before_med_w": 23.35, "before_wide_pct": 50.3,
    },
    "Muurame": {
        "note": "77.7% of urban segments fell in hallucinated >=20m micro-segment cells",
        "before_segs": 21714, "before_mean_w": 15.17, "before_med_w": 25.14, "before_wide_pct": 44.8,
    },
    "Jyväskylä": {
        "note": "Partial border tile halo inflated median width from 7.23m to 11.62m & p90 to 27.39m",
        "before_segs": 19093, "before_mean_w": 8.47, "before_med_w": 11.62, "before_wide_pct": 7.6,
    },
    "Tampere": {
        "note": "Clean control city in Finland (0% segments touched by artifact guard)",
        "before_segs": 31377, "before_mean_w": 7.80, "before_med_w": 7.37, "before_wide_pct": 3.9,
    },
    "Hadera": {
        "note": "Clean wide-street Israel control (genuine multi-lane avenues preserved at 0% removal)",
        "before_segs": 311, "before_mean_w": 15.26, "before_med_w": 12.08, "before_wide_pct": 42.1,
    },
    "Ramat HaSharon": {
        "note": "Widest city in Israel control (0% segments removed by filter)",
        "before_segs": 1673, "before_mean_w": 15.77, "before_med_w": 13.13, "before_wide_pct": 41.8,
    },
}


def _round_or_none(v: Any, digits: int = 2) -> float | None:
    if v is None or (isinstance(v, float) and (math.isnan(v) or math.isinf(v))):
        return None
    val = round(float(v), digits)
    return int(val) if digits == 0 else val


def fetch_country_matched_segs(code: str, cfg_map: dict[str, Any]) -> Path:
    """Optional fetch: match Overture urban named segments with Microsoft Road Detections."""
    STREET_WIDTHS_DIR.mkdir(parents=True, exist_ok=True)
    out_pq = STREET_WIDTHS_DIR / f"{code}_matched_segs.parquet"
    polys_pq = CACHE_DIR / f"city_polygons_{cfg_map['_release']}_v1.parquet"
    cities_list = json.loads((DATA_DIR / "countries" / f"{code}.json").read_text(encoding="utf-8"))
    valid_df = pd.DataFrame([
        {
            "city_id": c["id"],
            "city_name": c["name"],
            "city_mean_w": c.get("mean_width_m"),
            "city_med_len": c.get("median_street_m"),
        }
        for c in cities_list
    ])

    t0 = time.time()
    con = duckdb.connect()
    con.execute(
        "INSTALL spatial; LOAD spatial; INSTALL httpfs; LOAD httpfs; "
        "SET s3_region='us-west-2'; SET geometry_always_xy = true;"
    )
    con.register("valid_cities", valid_df)
    con.execute(
        f"""
        CREATE TEMP TABLE cpoly AS
        SELECT p.city_id, v.city_name, v.city_mean_w, v.city_med_len,
               ST_GeomFromWKB(p.geom_wkb) AS geom, p.xmin, p.xmax, p.ymin, p.ymax
        FROM read_parquet('{polys_pq.as_posix()}') p
        JOIN valid_cities v ON v.city_id = p.city_id
        WHERE p.country_code = '{code}'
        """
    )
    bx1, by1, bx2, by2 = con.execute(
        "SELECT MIN(xmin)-0.02, MIN(ymin)-0.02, MAX(xmax)+0.02, MAX(ymax)+0.02 FROM cpoly"
    ).fetchone()

    c_cfg = cfg_map[code]
    lang_tags = [t for t, _ in resolve_country_lang_tags(c_cfg)]
    lang_cols_sql = "".join(f", s.names.common['{lg}'] AS name_{lg}" for lg in lang_tags)
    lang_sel_sql = "".join(f", r.name_{lg}" for lg in lang_tags)
    seg_url = f"s3://overturemaps-us-west-2/release/{cfg_map['_release']}/theme=transportation/type=segment/*"

    con.execute(
        f"""
        CREATE TEMP TABLE ov_raw AS
        SELECT s.names.primary AS street_name{lang_cols_sql},
               s.class AS road_class,
               COALESCE(({ONEWAY_EXPR}), false) AS is_oneway,
               s.geometry,
               (s.bbox.xmin + s.bbox.xmax) / 2.0 AS mid_lon,
               (s.bbox.ymin + s.bbox.ymax) / 2.0 AS mid_lat
        FROM read_parquet('{seg_url}') s
        WHERE s.subtype = 'road'
          AND s.names.primary IS NOT NULL
          AND s.class IN ({URBAN_ROAD_CLASSES})
          AND s.bbox.xmin >= {bx1} AND s.bbox.xmax <= {bx2}
          AND s.bbox.ymin >= {by1} AND s.bbox.ymax <= {by2}
        """
    )
    con.execute(
        f"""
        CREATE TEMP TABLE ov_segs AS
        SELECT ROW_NUMBER() OVER () AS seg_id,
               c.city_id, c.city_name, c.city_mean_w, c.city_med_len,
               r.street_name{lang_sel_sql}, r.road_class,
               (CASE WHEN r.is_oneway AND r.road_class IN ('primary','secondary','tertiary') THEN 0.5 ELSE 1.0 END)
                 * ST_Length(ST_Transform(r.geometry, 'EPSG:4326', 'EPSG:3857', true)) * COS(RADIANS(r.mid_lat)) AS len_m,
               ST_LineInterpolatePoint(ST_Transform(r.geometry, 'EPSG:4326', 'EPSG:3857', true), 0.5) AS mid_pt_3857,
               r.mid_lat
        FROM ov_raw r
        JOIN cpoly c
          ON r.mid_lon BETWEEN c.xmin AND c.xmax
         AND r.mid_lat BETWEEN c.ymin AND c.ymax
         AND ST_Within(ST_Point(r.mid_lon, r.mid_lat), c.geom)
        """
    )

    ms_codes = ISO2_TO_MS_CODES[code]
    ms_urls = ", ".join(f"'{MS_BASE_URL}/country={mc}/{mc}.parquet'" for mc in ms_codes)
    con.execute(
        f"""
        CREATE TEMP TABLE ms_segs AS
        SELECT ROW_NUMBER() OVER () AS ms_id,
               c.city_id,
               m.width_meters,
               ST_Transform(m.geometry, 'EPSG:4326', 'EPSG:3857', true) AS g3857
        FROM read_parquet([{ms_urls}], union_by_name=true) m
        JOIN cpoly c
          ON (m.bbox.xmin + m.bbox.xmax) / 2.0 BETWEEN c.xmin AND c.xmax
         AND (m.bbox.ymin + m.bbox.ymax) / 2.0 BETWEEN c.ymin AND c.ymax
         AND ST_Within(ST_Point((m.bbox.xmin + m.bbox.xmax) / 2.0, (m.bbox.ymin + m.bbox.ymax) / 2.0), c.geom)
        WHERE m.width_meters IS NOT NULL AND m.width_meters > 0 AND m.width_meters < 100
          AND m.bbox.xmin >= {bx1} AND m.bbox.xmax <= {bx2}
          AND m.bbox.ymin >= {by1} AND m.bbox.ymax <= {by2}
        """
    )
    con.execute(
        """
        CREATE TEMP TABLE ms_cells AS
        SELECT ms_id, city_id, width_meters, g3857, gx, UNNEST(range(gy_min, gy_max + 1)) AS gy
        FROM (
            SELECT ms_id, city_id, width_meters, g3857,
                   UNNEST(range(CAST(FLOOR(ST_XMin(g3857)/40.0) AS BIGINT) - 1, CAST(FLOOR(ST_XMax(g3857)/40.0) AS BIGINT) + 2)) AS gx,
                   CAST(FLOOR(ST_YMin(g3857)/40.0) AS BIGINT) - 1 AS gy_min,
                   CAST(FLOOR(ST_YMax(g3857)/40.0) AS BIGINT) + 1 AS gy_max
            FROM ms_segs
        )
        """
    )
    con.execute(
        """
        CREATE TEMP TABLE ov_pts AS
        SELECT *,
               CAST(FLOOR(ST_X(mid_pt_3857)/40.0) AS BIGINT) AS gx,
               CAST(FLOOR(ST_Y(mid_pt_3857)/40.0) AS BIGINT) AS gy
        FROM ov_segs
        """
    )
    con.execute(
        """
        CREATE TEMP TABLE best_match AS
        SELECT seg_id, width_meters, dist_m
        FROM (
            SELECT o.seg_id, m.width_meters,
                   ST_Distance(o.mid_pt_3857, m.g3857) * COS(RADIANS(o.mid_lat)) AS dist_m,
                   ROW_NUMBER() OVER (PARTITION BY o.seg_id ORDER BY ST_Distance(o.mid_pt_3857, m.g3857)) AS rn
            FROM ov_pts o
            JOIN ms_cells m ON o.city_id = m.city_id AND o.gx = m.gx AND o.gy = m.gy
            WHERE ST_Distance(o.mid_pt_3857, m.g3857) * COS(RADIANS(o.mid_lat)) <= 20.0
        )
        WHERE rn = 1
        """
    )
    lang_out = "".join(f", o.name_{lg}" for lg in lang_tags)
    con.execute(
        f"""
        COPY (
            SELECT o.city_id, o.city_name, o.city_mean_w, o.city_med_len,
                   o.street_name{lang_out}, o.road_class, o.len_m,
                   b.width_meters, b.dist_m
            FROM ov_segs o LEFT JOIN best_match b ON o.seg_id = b.seg_id
        ) TO '{out_pq.as_posix()}' (FORMAT PARQUET)
        """
    )
    con.close()
    print(f"[{code}] Built {out_pq} in {time.time() - t0:.1f}s", flush=True)
    return out_pq


def normalize_matched_df(
    pq_path: Path,
    country_cfg: dict[str, Any],
    rules: dict[str, dict[str, list[str]]],
) -> tuple[pd.DataFrame, pd.DataFrame, dict[str, str], float]:
    """Normalize segment-level parquet using exact repo rules via unique-tuple memoization."""
    df = pd.read_parquet(pq_path)
    match_pct = round(100.0 * float(df["width_meters"].notna().mean()), 1)

    langs = country_cfg["languages"]
    tag_pairs = resolve_country_lang_tags(country_cfg)
    tag_rule_map = dict(tag_pairs)
    lang_cols = [c for c in df.columns if c.startswith("name_")]

    # Normalize only distinct raw name tuples so even 1.6M-row Italy runs in <3 seconds
    uniq_cols = ["street_name"] + lang_cols
    uniq_df = df[uniq_cols].drop_duplicates()
    key_map: dict[tuple[Any, ...], tuple[str, str]] = {}
    for row in uniq_df.itertuples(index=False, name=None):
        raw_p = row[0]
        ln = {
            lang_cols[i][5:]: row[i + 1]
            for i in range(len(lang_cols))
            if isinstance(row[i + 1], str) and row[i + 1]
        }
        ck, _, disp, is_num = normalize_street_with_tags(
            raw_p, ln or None, langs, rules, tag_rule_langs=tag_rule_map
        )
        key_map[row] = ("" if is_num else ck, disp)

    norm_keys: list[str] = []
    disps: list[str] = []
    for row in df[uniq_cols].itertuples(index=False, name=None):
        ck, disp = key_map[row]
        norm_keys.append(ck)
        disps.append(disp)

    df["norm_key"] = norm_keys
    df["disp"] = disps
    df = df[df["norm_key"].str.len() > 0].copy()
    df["len_m"] = pd.to_numeric(df["len_m"], errors="coerce").fillna(0.0).clip(lower=0.0)
    df["is_arterial"] = df["road_class"].isin(["primary", "secondary", "tertiary"])
    valid_w = df["width_meters"].notna() & (df["width_meters"] >= MIN_WIDTH_M) & (df["width_meters"] <= MAX_WIDTH_M)
    df["matched_len"] = np.where(valid_w, df["len_m"], 0.0)
    df["w_times_len"] = np.where(valid_w, df["width_meters"] * df["len_m"], 0.0)
    df["art_len"] = np.where(df["is_arterial"], df["len_m"], 0.0)

    # Aggregate segments to (city_id, norm_key)
    st = df.groupby(["city_id", "city_name", "norm_key"], as_index=False).agg(
        disp=("disp", "first"),
        raw=("street_name", "first"),
        len_m=("len_m", "sum"),
        matched_len=("matched_len", "sum"),
        w_times_len=("w_times_len", "sum"),
        art_len=("art_len", "sum"),
    )
    st = st[st["len_m"] > 0].copy()
    st["width_m"] = np.where(st["matched_len"] > 0, st["w_times_len"] / st["matched_len"], np.nan)
    st["art_pct"] = 100.0 * st["art_len"] / st["len_m"].clip(lower=1.0)

    cbase = st.groupby("city_id", as_index=False).agg(
        c_med_len=("len_m", "median"),
        c_med_w=("width_m", "median"),
    )
    st = st.merge(cbase, on="city_id", how="left")
    st["rel_len"] = st["len_m"] / st["c_med_len"].clip(lower=1.0)
    st["w_delta"] = st["width_m"] - st["c_med_w"]

    # Most common display spelling per norm_key
    disp_mode = df.groupby("norm_key")["disp"].agg(lambda s: s.value_counts().index[0]).to_dict()
    return df, st, disp_mode, match_pct


def summarize_patterns(st: pd.DataFrame, patterns: list[str]) -> dict[str, Any] | None:
    """Merge synonymous keys per city matching `patterns`, return verified median length/width stats."""
    mask = st["norm_key"].apply(lambda ck: any(p == ck or ck.endswith(" " + p) for p in patterns))
    sub = st[mask]
    if sub.empty:
        return None
    per_c = sub.groupby(["city_id", "city_name"], as_index=False).agg(
        len_m=("len_m", "sum"),
        c_med_len=("c_med_len", "first"),
        c_med_w=("c_med_w", "first"),
        w_times_len=("w_times_len", "sum"),
        matched_len=("matched_len", "sum"),
        art_len=("art_len", "sum"),
    )
    with_w = per_c["matched_len"] > 0
    per_c["w"] = np.where(with_w, per_c["w_times_len"] / per_c["matched_len"], np.nan)
    per_c["rel"] = per_c["len_m"] / per_c["c_med_len"].clip(lower=1.0)
    per_c["wd"] = per_c["w"] - per_c["c_med_w"]
    per_c["art"] = 100.0 * per_c["art_len"] / per_c["len_m"].clip(lower=1.0)
    if per_c["w"].notna().sum() == 0:
        return None

    lens = per_c["len_m"].to_numpy()
    mean_len = float(np.mean(lens))
    shortest = per_c.sort_values("len_m").iloc[0]
    longest = per_c.sort_values("len_m", ascending=False).iloc[0]
    return {
        "n": int(len(per_c)),
        "len_m": int(round(float(np.median(lens)))),
        "mean_len_m": int(round(mean_len)),
        "rel_len": round(float(per_c["rel"].median()), 2),
        "width_m": round(float(per_c["w"].median()), 2),
        "width_delta_m": round(float(per_c["wd"].median()), 2),
        "art_pct": int(round(float(per_c["art"].mean()))),
        "min_m": int(round(float(shortest["len_m"]))),
        "max_m": int(round(float(longest["len_m"]))),
        "cv": round(float(np.std(lens) / mean_len), 2) if mean_len > 0 else 0.0,
        "min_city": str(shortest["city_name"]),
        "max_city": str(longest["city_name"]),
    }


def build_country_prestige(
    code: str,
    cfg_map: dict[str, Any],
    rules: dict[str, dict[str, list[str]]],
) -> tuple[dict[str, Any], pd.DataFrame, pd.DataFrame]:
    pq_path = STREET_WIDTHS_DIR / f"{code}_matched_segs.parquet"
    df, st, disp_mode, match_pct = normalize_matched_df(pq_path, cfg_map[code], rules)

    curated_map = {"IL": IL_CURATED, "IT": IT_CURATED, "BY": BY_CURATED}[code]
    items: list[dict[str, Any]] = []
    for name, en_name, cat, pats, hl, note in curated_map:
        s = summarize_patterns(st, pats)
        if not s or s["n"] < 5:
            continue
        items.append({
            "name": name,
            "en_name": en_name,
            "cat": cat,
            "n": s["n"],
            "len_m": s["len_m"],
            "rel_len": s["rel_len"],
            "width_m": s["width_m"],
            "width_delta_m": s["width_delta_m"],
            "art_pct": s["art_pct"],
            "highlight": hl,
            "note": note,
        })

    # Compute exact recurring key-level ranking across ALL keys in country
    min_cities = {"IL": 12, "IT": 100, "BY": 20}[code]
    agg = st.groupby("norm_key", as_index=False).agg(
        n=("city_id", "nunique"),
        len_m=("len_m", "median"),
        rel_len=("rel_len", "median"),
        width_m=("width_m", "median"),
        width_delta_m=("w_delta", "median"),
        art_pct=("art_pct", "mean"),
    )
    agg["disp"] = agg["norm_key"].map(disp_mode)
    agg = agg.dropna(subset=["width_m", "width_delta_m", "rel_len"]).copy()
    sub = agg[agg["n"] >= min_cities].copy()
    l_std = float(np.log(sub["rel_len"]).std())
    w_std = float(sub["width_delta_m"].std())
    sub["z_l"] = (np.log(sub["rel_len"]) - np.log(sub["rel_len"]).mean()) / l_std if l_std > 0 else 0.0
    sub["z_w"] = (sub["width_delta_m"] - sub["width_delta_m"].mean()) / w_std if w_std > 0 else 0.0
    sub["idx"] = (sub["z_l"] + sub["z_w"]) / 2.0

    def to_short_rows(df_in: pd.DataFrame) -> list[dict[str, Any]]:
        return [
            {
                "name": str(r["disp"]),
                "n": int(r["n"]),
                "len_m": int(round(float(r["len_m"]))),
                "rel_len": round(float(r["rel_len"]), 2),
                "width_m": round(float(r["width_m"]), 2),
                "width_delta_m": round(float(r["width_delta_m"]), 2),
                "art_pct": int(round(float(r["art_pct"]))),
            }
            for _, r in df_in.iterrows()
        ]

    short_narrow_df = sub[
        (sub["width_delta_m"] <= 0.15)
        & (sub["rel_len"] <= 0.95)
        & (~sub["disp"].str.startswith("כיכר", na=False))
    ].sort_values("idx").head(12)
    long_wide_df = sub[(sub["width_delta_m"] >= 0.15) & (sub["rel_len"] >= 1.25)].sort_values("idx", ascending=False).head(12)
    asymmetric: dict[str, Any] = {
        "short_narrow": to_short_rows(short_narrow_df if not short_narrow_df.empty else sub.sort_values("idx").head(12)),
        "long_wide": to_short_rows(long_wide_df if not long_wide_df.empty else sub.sort_values("idx", ascending=False).head(12)),
    }
    if code == "IL":
        ln_items = sorted(
            [it for it in items if it["rel_len"] >= 1.25 and it["width_delta_m"] <= -0.30],
            key=lambda x: x["width_delta_m"],
        )[:10]
        sw_items = sorted(
            [it for it in items if it["rel_len"] <= 0.90 and it["width_delta_m"] >= 1.50],
            key=lambda x: -x["width_delta_m"],
        )[:8]
        # Chabad check
        chabad = summarize_patterns(st, ["חב\"ד"])
        if chabad:
            sw_items.append({
                "name": "חב\"ד (Chabad)",
                "en_name": "Chabad",
                "cat": "culture",
                **chabad,
            })
        var_specs = [
            ("אבן גבירול (Ibn Gabirol)", ["אבן גבירול", "שלמה אבן גבירול"]),
            ("שמעון פרס (Shimon Peres)", ["שמעון פרס", "פרס"]),
            ("אלי כהן (Eli Cohen)", ["אלי כהן"]),
            ("ניל\"י (NILI)", ["ניל\"י"]),
            ("מצדה (Masada)", ["מצדה"]),
            ("השלום (HaShalom)", ["השלום"]),
        ]
        hv_rows = []
        for lbl, pats in var_specs:
            vs = summarize_patterns(st, pats)
            if vs:
                hv_rows.append({"name": lbl, **vs})
        asymmetric["long_narrow"] = ln_items
        asymmetric["short_wide"] = sw_items
        asymmetric["high_variance"] = sorted(hv_rows, key=lambda x: -x["cv"])

    meta = COUNTRY_META[code]
    obj = {
        "code": code,
        "name": meta["name"],
        "cities_count": int(st["city_id"].nunique()),
        "total_segments": int(len(df)),
        "match_pct": match_pct,
        "med_len_m": int(round(float(st["len_m"].median()))),
        "med_width_m": round(float(st["width_m"].median()), 2),
        "description": meta["description"],
        "categories_meta": meta["categories"],
        "items": items,
        "asymmetric": asymmetric,
    }
    return obj, st, agg


def build_il_category_summary(st_il: pd.DataFrame) -> list[dict[str, Any]]:
    groups = [
        ("PMs & Founders", "#3b82f6", [
            ["יצחק רבין", "רבין"], ["מנחם בגין", "בגין"], ["דוד בן גוריון", "בן גוריון", "שדרות דוד בן גוריון"],
            ["אריאל שרון", "שרון"], ["יצחק שמיר", "שמיר"], ["הרצל", "בנימין זאב הרצל", "תיאודור הרצל"],
            ["ויצמן", "חיים ויצמן"], ["לוי אשכול", "אשכול"], ["משה שרת", "שרת"],
            ["שמעון פרס", "פרס"], ["גולדה מאיר", "גולדה"], ["יצחק בן צבי", "בן צבי"],
            ["ז'בוטינסקי", "זאב ז'בוטינסקי"], ["ארלוזורוב", "חיים ארלוזורוב"], ["רוטשילד"],
        ]),
        ("Military & Underground", "#f59e0b", [
            ["ההגנה"], ["הפלמ\"ח"], ["אצ\"ל", "האצ\"ל"], ["לח\"י", "הלח\"י"], ["ניל\"י"],
            ["טרומפלדור", "יוסף טרומפלדור"], ["אלי כהן"], ["משה דיין"], ["יגאל אלון"],
            ["מוטה גור"], ["רפאל איתן"], ["מרדכי מקלף"], ["סטרומה"], ["מצדה"],
            ["בר כוכבא"], ["המכבים"], ["ששת הימים"], ["המעפילים"],
        ]),
        ("Rabbis & Sages", "#06b6d4", [
            ["הרב הרצוג"], ["רש\"י"], ["הרב קוק", "קוק"], ["רבי עקיבא"], ["הרב עוזיאל"],
            ["הרב עובדיה יוסף", "עובדיה יוסף"], ["חפץ חיים"], ["רמח\"ל"], ["הרמב\"ם"],
            ["חב\"ד"], ["רבי טרפון"], ["רבנו תם"], ["הגר\"א"],
        ]),
        ("Male Poets & Writers", "#10b981", [
            ["יהודה הלוי"], ["ביאליק", "חיים נחמן ביאליק"], ["אחד העם"], ["שלום עליכם"],
            ["אבן גבירול", "שלמה אבן גבירול"], ["ברנר", "יוסף חיים ברנר"], ["ש\"י עגנון", "עגנון"],
            ["טשרניחובסקי", "שאול טשרניחובסקי"], ["אהוד מנור"], ["נתן אלתרמן", "אלתרמן"],
            ["אבן עזרא"], ["מנדלי מוכר ספרים", "מנדלי"], ["יאנוש קורצ'אק", "קורצ'אק"],
            ["יל\"ג"], ["דובנוב"], ["שפינוזה"],
        ]),
        ("Commemorated Women", "#f43f5e", [
            ["חנה סנש"], ["נעמי שמר"], ["רחל המשוררת", "רחל"], ["דבורה הנביאה", "דבורה"],
            ["לאה גולדברג"], ["גולדה מאיר"], ["אסתר המלכה", "אסתר"], ["מרים", "מרים הנביאה", "מרים החשמונאית"],
            ["אנה פרנק"], ["שושנה דמארי"], ["שרה אהרונסון"], ["עפרה חזה"], ["ברוריה"],
            ["הנרייטה סאלד", "סאלד"], ["מניה שוחט"], ["זלדה"], ["תרצה אתר"],
        ]),
        ("Flowers, Trees & Nature", "#a855f7", [
            ["ירושלים"], ["התאנה", "תאנה"], ["הגפן", "גפן"], ["הזית", "זית"],
            ["הרקפת", "רקפת"], ["הברוש", "ברוש"], ["השיטה", "שיטה"], ["השקד", "שקד"],
            ["סביון", "הסביון"], ["נורית", "הנורית"], ["האלון", "אלון"], ["כלנית", "הכלנית"],
            ["חרצית", "החרצית"], ["יערה"], ["דוכיפת", "הדוכיפת"], ["צפת"], ["חברון"], ["עין גדי"],
        ]),
    ]
    out: list[dict[str, Any]] = []
    for label, color, member_pats in groups:
        stats = [summarize_patterns(st_il, p) for p in member_pats]
        valid = [s for s in stats if s and s["n"] >= 4]
        out.append({
            "label": label,
            "color": color,
            "sample_names": len(valid),
            "med_len_m": int(round(float(np.median([s["len_m"] for s in valid])))),
            "med_width_m": round(float(np.median([s["width_m"] for s in valid])), 2),
            "med_width_delta_m": round(float(np.median([s["width_delta_m"] for s in valid])), 2),
            "art_pct": int(round(float(np.mean([s["art_pct"] for s in valid])))),
        })
    return out


def compute_streets_v4_rel(
    cc: str,
    cfg_map: dict[str, Any],
    rules: dict[str, dict[str, list[str]]],
    target_keys: list[str],
) -> tuple[int, dict[str, tuple[int, float, int]]]:
    """Compute exact (n_cities, med_rel_len, med_len_m) for selected keys from cached v5 parquet."""
    pq = CACHE_DIR / f"{cc}_{cfg_map['_release']}_streets_v5.parquet"
    cities = json.loads((DATA_DIR / "countries" / f"{cc}.json").read_text(encoding="utf-8"))
    valid_ids = {c["id"] for c in cities}
    df = pd.read_parquet(pq)
    df = df[df["city_id"].isin(valid_ids)].copy()

    c_cfg = cfg_map[cc]
    langs = c_cfg["languages"]
    tag_rule_map = dict(resolve_country_lang_tags(c_cfg))
    lang_cols = [c for c in df.columns if c.startswith("name_")]
    uniq_cols = ["street_name"] + lang_cols
    key_map: dict[tuple[Any, ...], str] = {}
    for row in df[uniq_cols].drop_duplicates().itertuples(index=False, name=None):
        ln = {
            lang_cols[i][5:]: row[i + 1]
            for i in range(len(lang_cols))
            if isinstance(row[i + 1], str) and row[i + 1]
        }
        ck, _, _, is_num = normalize_street_with_tags(
            row[0], ln or None, langs, rules, tag_rule_langs=tag_rule_map
        )
        key_map[row] = "" if is_num else ck

    df["norm_key"] = [key_map[r] for r in df[uniq_cols].itertuples(index=False, name=None)]
    df = df[df["norm_key"].str.len() > 0].copy()
    st = df.groupby(["city_id", "norm_key"], as_index=False).agg(len_m=("len_m", "sum"))
    st = st[st["len_m"] > 0]
    cmed = st.groupby("city_id")["len_m"].median().to_dict()
    st["rel"] = st["len_m"] / st["city_id"].map(cmed)

    res: dict[str, tuple[int, float, int]] = {}
    for tk in target_keys:
        sub = st[st["norm_key"] == tk]
        if not sub.empty:
            res[tk] = (
                int(sub["city_id"].nunique()),
                round(float(sub["rel"].median()), 2),
                int(round(float(sub["len_m"].median()))),
            )
    return len(valid_ids), res


def build_international_divide(
    prestige: dict[str, Any],
    cfg_map: dict[str, Any],
    rules: dict[str, dict[str, list[str]]],
) -> list[dict[str, Any]]:
    def find_item(cc: str, name_part: str) -> dict[str, Any]:
        for it in prestige[cc]["items"]:
            if name_part in it["name"] or name_part in it["en_name"]:
                return it
        raise KeyError(f"{cc}: missing {name_part}")

    il_lo, il_hi = find_item("IL", "ניל\"י"), find_item("IL", "בן גוריון")
    il_lo2, il_hi2 = find_item("IL", "חנה סנש"), find_item("IL", "יצחק רבין")
    by_lo, by_hi = find_item("BY", "Chekhov"), find_item("BY", "Soviet St")
    by_lo2, by_hi2 = find_item("BY", "Lomonosov"), find_item("BY", "Lenin St")
    it_lo, it_hi = find_item("IT", "Tina Anselmi"), find_item("IT", "Aldo Moro")
    it_lo2, it_hi2 = find_item("IT", "Vivaldi"), find_item("IT", "Corso Vittorio Emanuele")

    out = [
        {
            "code": "IL", "country": "Israel", "cities": prestige["IL"]["cities_count"],
            "low_label": f"NILI ({il_lo['len_m']}m) / Hannah Szenes ({il_lo2['len_m']}m)",
            "low_rel": il_lo["rel_len"], "low_len_m": il_lo["len_m"],
            "high_label": f"Ben-Gurion ({il_hi['len_m']:,}m) / Rabin ({il_hi2['len_m']:,}m)",
            "high_rel": il_hi["rel_len"], "high_len_m": il_hi["len_m"],
        },
        {
            "code": "BY", "country": "Belarus", "cities": prestige["BY"]["cities_count"],
            "low_label": f"Chekhov ({by_lo['len_m']}m) / Lomonosov ({by_lo2['len_m']}m)",
            "low_rel": by_lo["rel_len"], "low_len_m": by_lo["len_m"],
            "high_label": f"Soviet St ({by_hi['len_m']:,}m) / Lenin ({by_hi2['len_m']:,}m)",
            "high_rel": by_hi["rel_len"], "high_len_m": by_hi["len_m"],
        },
        {
            "code": "IT", "country": "Italy", "cities": prestige["IT"]["cities_count"],
            "low_label": f"Tina Anselmi ({it_lo['len_m']}m) / Vivaldi ({it_lo2['len_m']}m)",
            "low_rel": it_lo["rel_len"], "low_len_m": it_lo["len_m"],
            "high_label": f"Aldo Moro ({it_hi['len_m']}m) / C. V. Emanuele ({it_hi2['len_m']}m)",
            "high_rel": it_hi["rel_len"], "high_len_m": it_hi["len_m"],
        },
    ]

    v4_specs = [
        ("ES", "Spain", ["quevedo", "maria zambrano", "juan carlos i", "europa"],
         "quevedo", lambda m: f"Quevedo ({m['quevedo'][2]}m) / Zambrano ({m['maria zambrano'][2]}m)",
         "juan carlos i", lambda m: f"Juan Carlos I ({m['juan carlos i'][2]}m) / Europa ({m['europa'][2]}m)"),
        ("FI", "Finland", ["ainon", "kyllikin", "kirkko"],
         "ainon", lambda m: f"Aino ({m['ainon'][2]}m) / Kyllikki ({m['kyllikin'][2]}m)",
         "kirkko", lambda m: f"Church Rd / Kirkkotie ({m['kirkko'][2]}m)"),
        ("NO", "Norway", ["balders", "friggs", "kirke", "stor"],
         "balders", lambda m: f"Balder ({m['balders'][2]}m) / Frigg ({m['friggs'][2]}m)",
         "kirke", lambda m: f"Church St / Kirkegata ({m['kirke'][2]:,}m)"),
    ]
    for cc, cname, keys, lk, llbl_fn, hk, hlbl_fn in v4_specs:
        pq = CACHE_DIR / f"{cc}_{cfg_map['_release']}_streets_v5.parquet"
        if pq.exists():
            nc, rmap = compute_streets_v4_rel(cc, cfg_map, rules, keys)
            lo_rel, lo_len = rmap[lk][1], rmap[lk][2]
            hi_rel, hi_len = rmap[hk][1], rmap[hk][2]
            out.append({
                "code": cc, "country": cname, "cities": nc,
                "low_label": llbl_fn(rmap), "low_rel": lo_rel, "low_len_m": lo_len,
                "high_label": hlbl_fn(rmap), "high_rel": hi_rel, "high_len_m": hi_len,
            })

    for row in out:
        row["ratio_gap"] = round(row["high_rel"] / max(0.05, row["low_rel"]), 1)
    return sorted(out, key=lambda r: -r["ratio_gap"])


def build_cross_border_cliches(benchmark_codes: set[str] | None = None) -> list[dict[str, Any]]:
    skip = benchmark_codes or set()
    by_key_ccs: dict[str, set[str]] = defaultdict(set)
    by_key_cities: dict[str, int] = defaultdict(int)
    for p in sorted((DATA_DIR / "search").glob("*.json")):
        cc = p.stem
        if cc in skip:
            continue
        sd = json.loads(p.read_text(encoding="utf-8"))
        for k, v in sd.get("streets", {}).items():
            by_key_ccs[k].add(cc)
            by_key_cities[k] += int(v[1]) if isinstance(v, list) and len(v) > 1 else 1
    top = sorted(by_key_ccs.items(), key=lambda kv: (-len(kv[1]), -by_key_cities[kv[0]], kv[0]))[:20]
    return [
        {
            "key": k,
            "label": k.title(),
            "n_countries": len(ccs),
            "total_cities": by_key_cities[k],
            "countries": sorted(ccs),
        }
        for k, ccs in top
    ]


def build_ml_artifact_audit() -> list[dict[str, Any]]:
    lookup: dict[str, tuple[str, dict[str, Any]]] = {}
    for cc in ("FI", "IL"):
        for c in json.loads((DATA_DIR / "countries" / f"{cc}.json").read_text(encoding="utf-8")):
            lookup[c["name"]] = (cc, c)

    rows: list[dict[str, Any]] = []
    for name, b in FI_BEFORE_AUDIT.items():
        cc, c = lookup[name]
        rows.append({
            "name": name,
            "country": cc,
            "is_control": cc == "IL" or name == "Tampere",
            "before_segs": b["before_segs"],
            "after_segs": c.get("ms_road_segs"),
            "before_mean_w": b["before_mean_w"],
            "after_mean_w": c.get("mean_width_m"),
            "before_med_w": b["before_med_w"],
            "after_med_w": c.get("median_width_m"),
            "before_wide_pct": b["before_wide_pct"],
            "after_wide_pct": c.get("wide_road_pct"),
            "note": b["note"],
        })
    return rows


def build_rural_wide_road_audit(benchmark_codes: set[str] | None = None) -> list[dict[str, Any]]:
    """Audit cities where >=80% of detected road length is >=14m wide."""
    skip = benchmark_codes or set()
    cities_by_cc: dict[str, list[dict[str, Any]]] = {}
    for p in sorted((DATA_DIR / "countries").glob("*.json")):
        if p.stem in skip:
            continue
        cities_by_cc[p.stem] = json.loads(p.read_text(encoding="utf-8"))
    return audit_rural_wide_outliers(cities_by_cc, wide_threshold=80.0)


def build_ms_coverage_gaps_audit(benchmark_codes: set[str] | None = None) -> list[dict[str, Any]]:
    """Summarize remaining cities without Microsoft ML road widths by country."""
    skip = benchmark_codes or set()
    summary = json.loads((DATA_DIR / "summary.json").read_text(encoding="utf-8"))
    notes_by_cc = {
        "CH": "NW Switzerland excluded from upstream Microsoft 2025.04.28 aerial imagery (microsoft/RoadDetections#21); 0 segments across CHE/FRA/DEU/ITA/AUT.",
        "MD": "Edineț has only 7 segments in MDA.parquet (0 in ROU/UKR), below the >=10 segment quality threshold.",
        "UA": "Interior Ukrainian municipalities missing upstream Microsoft 2025.04.28 detections across UKR and neighboring partitions.",
        "RU": "Remote Urals/Siberian towns missing upstream Microsoft 2025.04.28 detections across RUS and neighboring partitions.",
        "VN": "Northern Vietnam wards (Bắc Ninh, Lào Cai, Phú Thọ, Sơn La) fall in patchwork upstream Microsoft 2025.04.28 imagery gaps (0 segments in Vu Ninh & Nghĩa Lộ; CHN partition absent on Source Coop, 0 in LAO).",
        "CN": "Upstream Microsoft ML Road Detections 2025.04.28 on Source Cooperative omits the CHN partition (HTTP 404 across all 235 country partitions).",
        "JP": "Upstream Microsoft ML Road Detections 2025.04.28 on Source Cooperative omits the JPN partition (HTTP 404 across all 235 country partitions).",
        "KR": "Upstream Microsoft ML Road Detections 2025.04.28 on Source Cooperative omits the KOR partition (HTTP 404 across all 235 country partitions).",
        "HK": "Upstream Microsoft ML Road Detections 2025.04.28 on Source Cooperative omits the HKG partition (HTTP 404 across all 235 country partitions).",
        "MO": "Upstream Microsoft ML Road Detections 2025.04.28 on Source Cooperative omits the MAC partition (HTTP 404 across all 235 country partitions).",
        "KP": "Upstream Microsoft ML Road Detections 2025.04.28 on Source Cooperative omits the PRK partition (HTTP 404 across all 235 country partitions).",
        "GL": "Upstream Microsoft ML Road Detections 2025.04.28 on Source Cooperative omits the GRL partition (HTTP 404 across all 235 country partitions).",
        "BM": "Upstream Microsoft ML Road Detections 2025.04.28 on Source Cooperative omits the BMU partition (HTTP 404 across all 235 country partitions).",
        "NF": "Upstream Microsoft ML Road Detections 2025.04.28 on Source Cooperative omits the NFK partition (HTTP 404 across all 235 country partitions).",
        "PM": "Upstream Microsoft ML Road Detections 2025.04.28 on Source Cooperative omits the SPM partition (HTTP 404 across all 235 country partitions).",
        "SJ": "Upstream Microsoft ML Road Detections 2025.04.28 on Source Cooperative omits the SJM partition (HTTP 404 across all 235 country partitions).",
        "PN": "Pitcairn Islands (Adamstown) has 0 Microsoft ML Road Detections segments intersecting its urban core in PCN.parquet.",
    }
    rows: list[dict[str, Any]] = []
    for cs in summary.get("countries", []):
        cc = cs["code"]
        if cc in skip or cs.get("is_benchmark"):
            continue
        cities = json.loads((DATA_DIR / "countries" / f"{cc}.json").read_text(encoding="utf-8"))
        missing = [c["name"] for c in cities if c.get("mean_width_m") is None]
        if not missing:
            continue
        n_tot = len(cities)
        rows.append({
            "code": cc,
            "name": cs["name"],
            "cities_count": n_tot,
            "missing_count": len(missing),
            "coverage_pct": round((n_tot - len(missing)) / max(1, n_tot) * 100.0, 1),
            "sample_missing": missing[:10],
            "note": notes_by_cc.get(cc, "Missing upstream Microsoft ML Road Detections segments."),
        })
    rows.sort(key=lambda r: (-r["missing_count"], r["code"]))
    return rows


def main() -> None:
    parser = argparse.ArgumentParser(description="Build data/anomalies.json for World Street Rarity.")
    parser.add_argument("--fetch", action="store_true", help="Fetch & match street width parquets from Overture/MS if missing")
    args = parser.parse_args()

    raw_cfg = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    cfg_map: dict[str, Any] = {c["code"]: c for c in raw_cfg["countries"]}
    cfg_map["_release"] = raw_cfg["overture_release"]
    summary = json.loads((DATA_DIR / "summary.json").read_text(encoding="utf-8"))
    rules = load_lang_rules()

    existing: dict[str, Any] = {}
    if ANOMALIES_PATH.exists():
        existing = json.loads(ANOMALIES_PATH.read_text(encoding="utf-8"))

    target_deep = ("IL", "IT", "BY")
    if args.fetch:
        for cc in target_deep:
            if not (STREET_WIDTHS_DIR / f"{cc}_matched_segs.parquet").exists():
                fetch_country_matched_segs(cc, cfg_map)

    has_all_deep = all((STREET_WIDTHS_DIR / f"{cc}_matched_segs.parquet").exists() for cc in target_deep)
    if has_all_deep:
        prestige_countries: dict[str, Any] = {}
        st_by_cc: dict[str, pd.DataFrame] = {}
        for cc in target_deep:
            obj, st, _ = build_country_prestige(cc, cfg_map, rules)
            prestige_countries[cc] = obj
            st_by_cc[cc] = st
            print(f"[{cc}] Built prestige dataset: {len(obj['items'])} curated items ({obj['match_pct']}% width match)", flush=True)
        il_category_summary = build_il_category_summary(st_by_cc["IL"])
        international_divide = build_international_divide(prestige_countries, cfg_map, rules)
    else:
        print("Local street_widths parquets absent; preserving existing deep-dive sections.", flush=True)
        prestige_countries = existing.get("prestige_countries", {})
        il_category_summary = existing.get("il_category_summary", [])
        international_divide = existing.get("international_divide", [])

    benchmark_codes = {c["code"] for c in raw_cfg["countries"] if c.get("is_benchmark")}
    payload = {
        "updated_at": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "overture_release": summary.get("overture_release", raw_cfg["overture_release"]),
        "ms_road_detections_drop": summary.get("ms_road_detections_drop", "2025.04.28"),
        "prestige_countries": prestige_countries,
        "il_category_summary": il_category_summary,
        "international_divide": international_divide,
        "cross_border_cliches": build_cross_border_cliches(benchmark_codes),
        "ml_artifact_audit": build_ml_artifact_audit(),
        "rural_wide_road_audit": build_rural_wide_road_audit(benchmark_codes),
        "ms_coverage_gaps_audit": build_ms_coverage_gaps_audit(benchmark_codes),
    }
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    ANOMALIES_PATH.write_text(text, encoding="utf-8")
    print(f"Wrote {ANOMALIES_PATH} ({len(text) / 1024:.1f} KB)", flush=True)


if __name__ == "__main__":
    main()
