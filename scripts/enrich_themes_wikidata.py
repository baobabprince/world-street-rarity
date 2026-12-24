#!/usr/bin/env python3
"""Hybrid Wikidata Universal Concept, Thematic DNA & Gender Layer for World Street Rarity.

Operates strictly on top of existing `data/search/*.json`, `data/summary.json`,
and `config/wikidata_concepts.json` via the Wikidata Action API (never re-pulls S3
and never alters existing rarity scores):

Stage 1 (Top-Down Universal Concepts):
  - Fetches Wikidata entities (`props=labels|aliases|claims|sitelinks`) in batches of 50,
    reading `labels['mul']`, `aliases['mul']`, 35+ language labels, and all Wikipedia sitelinks.
  - Expands stems with language-aware morphology & precision guardrails (e.g. mandatory saint
    prefixes for saints; `strict_stems_only` to prevent DE `Bach` brooks matching J. S. Bach).
  - Performs exact normalized-key matching + deduplicated `city_idxs` union per country across
    all 44 search indices (`data/search/*.json`).

Stage 2 (Bottom-Up National Top-N Linking & Automatic Gender Balance):
  - Evaluates the top N recurring streets per country across all 44 countries.
  - Resolves unmatched streets via multi-language `wbsearchentities` + batch `wbgetentities`
    with strict `P31` noise filtering, token/surname fidelity checks, and country relevance.
  - Derives automatic 9-theme profiles and Wikidata `P21` gender balance for every country,
    plus a merged 44-country international people leaderboard.

Outputs `data/themes.json` (plus reusable `.cache/wikidata_*.json` caches).
"""
from __future__ import annotations

import argparse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import random
import re
import sys
import threading
import time
from typing import Any
import unicodedata

import requests

SCRIPT_DIR = Path(__file__).resolve().parent
ROOT = SCRIPT_DIR.parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from normalize import fold_for_key, fold_zh_t2s, load_lang_rules  # noqa: E402

DATA_DIR = ROOT / "data"
SEARCH_DIR = DATA_DIR / "search"
CACHE_DIR = ROOT / ".cache"
COUNTRIES_CFG_PATH = ROOT / "config" / "countries.json"
CONCEPTS_CFG_PATH = ROOT / "config" / "wikidata_concepts.json"
SUMMARY_PATH = DATA_DIR / "summary.json"
OUTPUT_PATH = DATA_DIR / "themes.json"

CONCEPT_ENTITIES_CACHE = CACHE_DIR / "wikidata_concept_entities.json"
STREET_SEARCH_CACHE = CACHE_DIR / "wikidata_street_links.json"
LINKED_ENTITIES_CACHE = CACHE_DIR / "wikidata_linked_entities.json"

USER_AGENT = (
    "WorldStreetRarity/1.0 "
    "(https://github.com/baobabprince/world-street-rarity; world-street-rarity@example.org)"
)
WIKIDATA_API = "https://www.wikidata.org/w/api.php"

ENTITY_LANGS = {
    "mul", "en", "it", "fr", "de", "es", "ca", "eu", "gl", "pt", "nl", "pl",
    "he", "ar", "sr", "hr", "bs", "mk", "ru", "uk", "be", "cs", "sk", "hu",
    "sl", "da", "sv", "nb", "nn", "no", "fi", "is", "et", "lv", "lt", "ro",
    "bg", "el", "mt", "sq", "cy", "ga", "lb",
    "tr", "af", "sw", "mg", "so", "am", "hi", "fa", "ku",
    "id", "ms", "vi", "th", "tl", "km", "my", "lo",
    "kk", "uz", "ky", "tg", "tk", "mn", "ps", "ka", "hy", "az", "mi",
    "zh", "zh-hans", "zh-hant", "zh-cn", "zh-tw", "zh-hk",
    "ja", "ko", "ur", "bn", "ne", "si", "ta", "dv", "dz",
    "fo", "kl", "pap",
}
_ZH_LANG_VARIANTS = ("zh", "zh-hans", "zh-cn", "zh-hant", "zh-tw", "zh-hk")
_CJK_RE = re.compile(r"[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]")
_ZH_COUNTRIES = {"CN", "TW", "HK", "MO"}
SITELINK_WIKIS = {f"{lg}wiki" for lg in ENTITY_LANGS if lg != "mul" and not lg.startswith("zh-")} | {"simplewiki"}

SAINT_PREFIXES = (
    "saint ", "st ", "san ", "santa ", "santo ", "sao ", "sankt ", "sint ",
    "sw ", "swietego ", "swietej ", "sv ", "sveti ", "svetog ", "svete ",
    "svata ", "svateho ", "svate ", "sf ", "sfantul ", "sfanta ", "agios ",
    "agias ", "agioy ", "agion ", "szent ", "pyhan ", "sant ", "sainte ",
    "notre dame", "marien", "mariacka", "nossa senhora", "madonna",
    "virgen", "vergine", "onze lieve vrouw", "johannis", "georgen", "martini",
    "nikolai", "nicolai", "petri", "pauli", "michaelis", "josefs", "jakobi",
    "andreae", "stephani", "katharinen", "santiago",
)

LEADING_ARTICLES = (
    "the ", "la ", "le ", "les ", "l ", "der ", "die ", "das ",
    "el ", "los ", "las ", "de ", "het ", "een ", "un ", "una ",
    "il ", "lo ", "gli ", "i ", "o ", "a ", "os ", "as ",
)

# Instances definitely not valid street commemoration concepts
BLOCKED_P31 = {
    "Q4167410",   # Wikimedia disambiguation page
    "Q11266439",  # Wikimedia template
    "Q4167836",   # Wikimedia category
    "Q17633526",  # Wikinews article
    "Q13406463",  # Wikimedia list article
    "Q11424",     # film
    "Q24869",     # feature film
    "Q5398426",   # television series
    "Q21191270",  # television series episode
    "Q15416",     # television program
    "Q7366",      # song
    "Q105543609", # musical work/composition
    "Q482994",    # album
    "Q134556",    # single
    "Q7889",      # video game
    "Q215380",    # musical group / band
    "Q571",       # book
    "Q7725634",   # literary work
    "Q8261",      # novel
    "Q5185279",   # poem
    "Q11032",     # newspaper
    "Q41298",     # magazine
    "Q196600",    # media franchise
    "Q1114461",   # comics
    "Q13442814",  # scholarly article
    "Q928830",    # metro station
    "Q79007",     # street
    "Q34442",     # road
    "Q83620",     # thoroughfare
    "Q101352",    # family name
    "Q202444",    # given name
    "Q12308941",  # male given name
    "Q11879590",  # female given name
    "Q3409032",   # unisex given name
    "Q4113954",   # surname
    "Q82799",     # name
    "Q476028",    # association football club
    "Q847017",    # sports club
    "Q4830453",   # business / enterprise
    "Q783794",    # company
    "Q3863",      # asteroid
    "Q82059",     # mine
    "Q2761147",   # surname variant / name
    "Q19847637",  # fictional character
    "Q15632617",  # fictional human
    "Q14897293",  # fictional entity
    "Q21199",     # natural number
    "Q28920044",  # positive integer
    "Q11563",     # number
    "Q28640",     # profession
    "Q12737077",  # occupation
    "Q4164871",   # position / office
    "Q7278",      # political party
    "Q22808320",  # human name disambiguation page
}
BLOCKED_QIDS = {"Q6458", "Q79007", "Q34442", "Q83620", "Q35355"}

HUMAN_P31 = {"Q5", "Q20643955"}
FEMALE_GENDERS = {"Q6581072", "Q1052281"}
MALE_GENDERS = {"Q6581097", "Q2449503"}

P31_FLORA = {
    "Q16521", "Q756", "Q10884", "Q506", "Q34740", "Q7432", "Q36732",
    "Q22715", "Q4421", "Q236371", "Q1107656", "Q22698", "Q188869",
    "Q336989",
}
P31_NATURE = {
    "Q8502", "Q54050", "Q39816", "Q4022", "Q23397", "Q165", "Q40080",
    "Q525", "Q523", "Q405", "Q634", "Q3504248", "Q124714", "Q55983715",
    "Q355304", "Q23442", "Q34763", "Q1620908", "Q468756", "Q34679",
}
P31_CIVIC = {
    "Q55488", "Q1339195", "Q3914", "Q44494", "Q38720", "Q185187",
    "Q12280", "Q23413", "Q57821", "Q330284", "Q132510", "Q83405",
    "Q44782", "Q25550691", "Q35054", "Q16917", "Q3918", "Q7075",
    "Q11635", "Q33506", "Q12518", "Q483110", "Q22667", "Q41176",
    "Q174782", "Q62832", "Q4989906", "Q16560", "Q1248784", "Q811979",
}
P31_RELIGION = {
    "Q16970", "Q2977", "Q108325", "Q44613", "Q160742", "Q32815",
    "Q34627", "Q43249", "Q9174", "Q178885", "Q13002315", "Q21070568",
    "Q43115", "Q22989102", "Q205985", "Q1310239", "Q39614",
}
P31_IDEALS = {
    "Q454", "Q2979", "Q37055", "Q50000", "Q7270", "Q7755", "Q1312",
    "Q190007", "Q10931", "Q47499", "Q7174", "Q815726", "Q13416790",
    "Q1197685", "Q132241", "Q47028", "Q7870", "Q491", "Q190507",
    "Q14795564",  # point in time / calendar date (e.g. national holiday dates)
}
P31_GEOGRAPHY = {
    "Q515", "Q1549591", "Q6256", "Q3624078", "Q5119", "Q10864048",
    "Q35657", "Q15284", "Q203300", "Q82794", "Q46831", "Q1620908",
    "Q532", "Q486972", "Q10742", "Q123705", "Q5107", "Q7275",
    "Q3957", "Q512187", "Q484170", "Q51929311", "Q12131624", "Q3024240",
    "Q16110", "Q36784", "Q1221156", "Q23058",
}
P31_LEADERS_EVENTS = {
    "Q178561", "Q198", "Q131569", "Q2401485", "Q176799", "Q1261152",
    "Q159719", "Q192909", "Q132241", "Q1190554", "Q22988604", "Q212948",
    "Q80895", "Q124734",
}

EXTRA_HIST_QIDS: dict[str, set[str]] = {
    "SI": {"Q533534", "Q131964", "Q153136", "Q15102440", "Q191077", "Q699923"},
    "CZ": {"Q131964", "Q42585", "Q153136", "Q533534"},
    "SK": {"Q131964", "Q171150", "Q153136"},
    "LT": {"Q49683", "Q172107"},
    "ME": {"Q3324486", "Q779011", "Q209876", "Q191077"},
    "RS": {"Q684030", "Q1061727", "Q191077", "Q3324486"},
    "HR": {"Q131964", "Q171150", "Q153136", "Q15102440", "Q191077"},
    "BA": {"Q131964", "Q191077", "Q3324486"},
    "GR": {"Q11772", "Q12544"},
    "CY": {"Q11772", "Q12544"},
    "TR": {"Q12560"},
    "IN": {"Q129286", "Q1775277", "Q33296", "Q83618"},
    "SA": {"Q12560", "Q12536", "Q8575586", "Q12490507"},
    "IQ": {"Q12560", "Q12536", "Q8575586", "Q149805"},
    "SY": {"Q12560", "Q8575586", "Q12536"},
    "JO": {"Q12560", "Q8575586"},
    "LB": {"Q12560"},
    "YE": {"Q12560", "Q267584", "Q199841"},
    "IR": {"Q18234383", "Q63158027", "Q107258515", "Q161205", "Q207991", "Q389688", "Q83891"},
    "KZ": {"Q15180", "Q34266"},
    "UZ": {"Q15180", "Q34266"},
    "KG": {"Q15180", "Q34266"},
    "TJ": {"Q15180", "Q34266"},
    "TM": {"Q15180", "Q34266"},
    "GE": {"Q15180", "Q34266"},
    "AM": {"Q15180", "Q34266"},
    "AZ": {"Q15180", "Q34266"},
    "AU": {"Q8680", "Q145"},
    "NZ": {"Q8680", "Q145"},
    "MY": {"Q8680"},
    "SG": {"Q8680"},
    "MM": {"Q8680"},
    "FJ": {"Q8680"},
    "PK": {"Q129286", "Q8680"},
    "BD": {"Q129286", "Q8680", "Q843"},
    "LK": {"Q8680"},
    "CN": {"Q13426199", "Q8733"},
    "TW": {"Q13426199", "Q8733", "Q188712"},
    "HK": {"Q8680", "Q148"},
    "MO": {"Q200464", "Q148"},
    "JP": {"Q188712"},
    "KR": {"Q503585", "Q28179"},
}

COUNTRY_DEMONYMS: dict[str, tuple[str, ...]] = {
    "SI": ("slovenian", "slovene"),
    "SK": ("slovak",),
    "CZ": ("czech", "bohemian"),
    "RS": ("serbian", "serb"),
    "ME": ("montenegrin", "serbian"),
    "BA": ("bosnian", "serbian", "croatian", "yugoslav"),
    "HR": ("croatian", "croat"),
    "LT": ("lithuanian",),
    "LV": ("latvian",),
    "EE": ("estonian",),
    "GR": ("greek",),
    "CY": ("cypriot", "greek"),
    "UA": ("ukrainian",),
    "PL": ("polish",),
    "IS": ("icelandic",),
    "BG": ("bulgarian",),
    "MK": ("macedonian",),
    "BY": ("belarusian",),
    "RU": ("russian",),
    "HU": ("hungarian",),
    "IT": ("italian",),
    "FR": ("french",),
    "DE": ("german",),
    "AT": ("austrian",),
    "CH": ("swiss",),
    "NL": ("dutch",),
    "BE": ("belgian", "flemish"),
    "GB": ("british", "english", "scottish", "welsh"),
    "IE": ("irish",),
    "US": ("american",),
    "CA": ("canadian",),
    "ES": ("spanish",),
    "PT": ("portuguese",),
    "BR": ("brazilian",),
    "AR": ("argentine", "argentinian"),
    "IL": ("israeli", "jewish", "hebrew"),
    "TR": ("turkish", "ottoman"),
    "MA": ("moroccan",),
    "DZ": ("algerian",),
    "TN": ("tunisian",),
    "LY": ("libyan",),
    "EG": ("egyptian",),
    "SD": ("sudanese",),
    "ML": ("malian",),
    "SN": ("senegalese",),
    "GM": ("gambian",),
    "GN": ("guinean",),
    "SL": ("sierra leonean",),
    "LR": ("liberian",),
    "CI": ("ivorian",),
    "BF": ("burkinabe", "burkinabé"),
    "GH": ("ghanaian",),
    "TG": ("togolese",),
    "BJ": ("beninese",),
    "NG": ("nigerian",),
    "CV": ("cape verdean", "cabo verdean"),
    "CM": ("cameroonian",),
    "GQ": ("equatorial guinean", "equatoguinean"),
    "GA": ("gabonese",),
    "CG": ("congolese",),
    "CD": ("congolese",),
    "AO": ("angolan",),
    "SS": ("south sudanese",),
    "DJ": ("djiboutian",),
    "ET": ("ethiopian",),
    "SO": ("somali",),
    "KE": ("kenyan",),
    "UG": ("ugandan",),
    "BI": ("burundian",),
    "TZ": ("tanzanian",),
    "MW": ("malawian",),
    "MZ": ("mozambican",),
    "ZM": ("zambian",),
    "ZW": ("zimbabwean",),
    "MG": ("malagasy",),
    "MU": ("mauritian",),
    "RE": ("reunionese", "french"),
    "YT": ("mahoran", "french"),
    "NA": ("namibian",),
    "BW": ("botswanan", "motswana"),
    "ZA": ("south african",),
    "LS": ("basotho", "lesotho"),
    "SZ": ("swazi", "emaswati"),
    "IN": ("indian",),
    "SA": ("saudi", "saudi arabian", "arab"),
    "AE": ("emirati", "arab"),
    "QA": ("qatari", "arab"),
    "BH": ("bahraini", "arab"),
    "KW": ("kuwaiti", "arab"),
    "OM": ("omani", "arab"),
    "YE": ("yemeni", "arab"),
    "JO": ("jordanian", "arab"),
    "LB": ("lebanese", "arab"),
    "SY": ("syrian", "arab"),
    "IQ": ("iraqi", "kurdish", "arab"),
    "IR": ("iranian", "persian"),
    "PS": ("palestinian", "arab"),
    "ID": ("indonesian", "javanese"),
    "TH": ("thai", "siamese"),
    "VN": ("vietnamese",),
    "PH": ("filipino", "philippine"),
    "MY": ("malaysian", "malay"),
    "SG": ("singaporean",),
    "MM": ("burmese", "myanmar"),
    "KH": ("cambodian", "khmer"),
    "LA": ("lao", "laotian"),
    "BN": ("bruneian",),
    "KZ": ("kazakh", "kazakhstani", "soviet"),
    "UZ": ("uzbek", "uzbekistani", "soviet"),
    "KG": ("kyrgyz", "kirghiz", "soviet"),
    "TJ": ("tajik", "tajikistani", "persian", "soviet"),
    "TM": ("turkmen", "soviet"),
    "AF": ("afghan", "pashtun"),
    "MN": ("mongolian", "mongol"),
    "GE": ("georgian", "soviet"),
    "AM": ("armenian", "soviet"),
    "AZ": ("azerbaijani", "azeri", "soviet"),
    "AU": ("australian", "british"),
    "NZ": ("new zealand", "kiwi", "british", "maori"),
    "PG": ("papua new guinean",),
    "FJ": ("fijian",),
    "NC": ("new caledonian", "french"),
    "PF": ("french polynesian", "tahitian", "french"),
    "VU": ("ni-vanuatu", "vanuatuan"),
    "PK": ("pakistani", "urdu"),
    "BD": ("bangladeshi", "bengali"),
    "NP": ("nepali", "nepalese"),
    "LK": ("sri lankan", "sinhalese", "tamil", "ceylonese"),
    "BT": ("bhutanese",),
    "CN": ("chinese",),
    "JP": ("japanese",),
    "KR": ("korean", "south korean"),
    "TW": ("taiwanese", "chinese"),
    "HK": ("hong kong", "chinese", "british"),
    "MO": ("macanese", "chinese", "portuguese"),
    "MR": ("mauritanian",),
    "NE": ("nigerien",),
    "TD": ("chadian",),
    "CF": ("central african",),
    "ST": ("santomean", "portuguese"),
    "ER": ("eritrean",),
    "RW": ("rwandan",),
    "KM": ("comorian", "comoran"),
    "SC": ("seychellois",),
    "GW": ("bissau-guinean", "guinean", "portuguese"),
    "KP": ("north korean", "korean"),
    "TL": ("timorese", "east timorese", "portuguese"),
    "MV": ("maldivian",),
    "AD": ("andorran", "catalan"),
    "LI": ("liechtensteiner", "german", "swiss"),
    "SM": ("sammarinese", "italian"),
    "FO": ("faroese", "danish"),
    "GL": ("greenlandic", "inuit", "danish"),
    "JE": ("jersey", "british"),
    "GG": ("guernsey", "british"),
    "IM": ("manx", "british"),
    "AX": ("aland", "finnish", "swedish"),
    "MC": ("monegasque", "french"),
    "VA": ("vatican", "italian", "pope", "catholic"),
    "GI": ("gibraltarian", "british"),
    "SJ": ("norwegian",),
    "BB": ("barbadian", "bajan"),
    "AG": ("antiguan", "barbudan"),
    "GD": ("grenadian",),
    "DM": ("dominican",),
    "KN": ("kittitian", "nevisian"),
    "VC": ("vincentian",),
    "BM": ("bermudian", "british"),
    "VI": ("american",),
    "VG": ("british",),
    "TC": ("british",),
    "AW": ("aruban", "dutch"),
    "CW": ("curacaoan", "dutch"),
    "SX": ("dutch",),
    "MF": ("french",),
    "BL": ("french",),
    "AI": ("anguillian", "british"),
    "BQ": ("dutch",),
    "MS": ("montserratian", "british"),
    "PM": ("french",),
    "FK": ("falkland", "british"),
    "SH": ("british",),
    "CX": ("australian",),
    "CC": ("australian",),
    "GU": ("guamanian", "chamorro", "american"),
    "MP": ("american", "chamorro"),
    "WS": ("samoan",),
    "TO": ("tongan",),
    "SB": ("solomon islander",),
    "KI": ("i-kiribati", "kiribati"),
    "AS": ("samoan", "american"),
    "CK": ("cook islander",),
    "FM": ("micronesian",),
    "MH": ("marshallese",),
    "PW": ("palauan",),
    "NF": ("australian", "norfolk"),
    "NU": ("niuean",),
    "PN": ("pitcairn", "british"),
    "TV": ("tuvaluan",),
}

SINGLE_WORD_BLOCKED_PERSON_DESC = (
    "actor", "actress", "footballer", "football player", "basketball player",
    "snooker player", "racing driver", "singer", "rapper", "youtuber",
    "comedian", "television", "tennis player", "baseball player", "cricketer",
    "ice hockey", "golfer", "boxer", "swimmer", "cyclist", "record producer",
    "film producer", "fashion model", "screenwriter",
    "business executive", "ceo", "figure skater", "skater", "soprano",
    "handball", "goalkeeper", "beauty pageant", "socialite", "wife of",
    "from 201", "from 202", "since 201",
)
_NON_HUMAN_FILLER_TOKENS = {
    "of", "the", "de", "la", "le", "del", "da", "do", "du", "des", "di",
    "in", "on", "at", "and", "et", "y", "e", "van", "von", "der", "den",
    "a", "an", "to",
}
HISTORICAL_ROLE_KEEP = (
    "poet", "composer", "playwright", "dramatist", "novelist", "philosopher",
    "statesman", "president", "king", "queen", "emperor", "saint", "general",
    "physicist", "scientist",
)
EPITHET_TOKENS = {
    "great", "grote", "grosse", "grand", "grande", "short", "young", "elder",
    "older", "minor", "major", "ii", "iii", "iv", "v", "vi", "vii", "viii",
}

SCI_OCC = {
    "Q169470", "Q593644", "Q170790", "Q11063", "Q864503", "Q39631",
    "Q205375", "Q81096", "Q901", "Q2095549", "Q4964182", "Q15976092",
    "Q1706722", "Q188094", "Q1622272", "Q212980", "Q1556464",
}
ART_OCC = {
    "Q36180", "Q49757", "Q6625963", "Q214917", "Q36834", "Q1028181",
    "Q1281618", "Q639669", "Q177220", "Q33999", "Q2526255", "Q42973",
    "Q482980", "Q33231", "Q486748", "Q18814623", "Q28389", "Q1930187",
    "Q11774202", "Q753110",
}
REL_OCC = {
    "Q42603", "Q29182", "Q133485", "Q1234713", "Q43115", "Q19546",
    "Q611644", "Q250867", "Q2539346", "Q1423891",
}
LDR_OCC = {
    "Q82955", "Q372436", "Q47064", "Q189290", "Q116", "Q12097",
    "Q16511993", "Q30461", "Q14212", "Q3242115", "Q15253558",
    "Q1397808", "Q4175034", "Q193391", "Q16533", "Q40348", "Q131512",
    "Q1255921", "Q19972536",
}


def _strip_parens(s: str) -> str:
    return re.sub(r"\s*\([^)]*\)\s*$", "", s).strip()


def _claims_ids(claims: dict[str, Any], prop: str) -> list[str]:
    out: list[str] = []
    for cl in claims.get(prop, []) or []:
        ms = cl.get("mainsnak") or {}
        dv = ms.get("datavalue") or {}
        if dv.get("type") == "wikibase-entityid":
            qid = (dv.get("value") or {}).get("id")
            if qid:
                out.append(qid)
    return out


class PoliteWikidataClient:
    """Thread-safe API client with pacing & exponential retry on 429/5xx."""

    def __init__(self, min_interval: float = 0.09, base_url: str = WIKIDATA_API) -> None:
        self.min_interval = min_interval
        self.base_url = base_url
        self._lock = threading.Lock()
        self._last_req = 0.0
        self._local = threading.local()
        self.consecutive_429 = 0
        self.max_consecutive_429 = 0

    def _session(self) -> requests.Session:
        sess = getattr(self._local, "sess", None)
        if sess is None:
            sess = requests.Session()
            sess.headers.update({"User-Agent": USER_AGENT})
            self._local.sess = sess
        return sess

    def get_json(self, params: dict[str, Any], url: str | None = None) -> dict[str, Any]:
        target_url = url or self.base_url
        for attempt in range(6):
            with self._lock:
                now = time.monotonic()
                wait = self.min_interval - (now - self._last_req)
                if wait > 0:
                    time.sleep(wait)
                self._last_req = time.monotonic()
            try:
                resp = self._session().get(target_url, params=params, timeout=10)
                if resp.status_code == 429:
                    ra = float(resp.headers.get("Retry-After", 2.0 + attempt * 2.0))
                    sleep_s = min(30.0, ra + random.uniform(0.5, 1.5))
                    with self._lock:
                        self._last_req = max(self._last_req, time.monotonic() + sleep_s)
                        self.consecutive_429 += 1
                        self.max_consecutive_429 = max(self.max_consecutive_429, self.consecutive_429)
                        c429 = self.consecutive_429
                    print(f"  [HTTP 429 #{c429}] {target_url} pausing {sleep_s:.1f}s...", flush=True)
                    time.sleep(sleep_s)
                    continue
                if resp.status_code >= 500:
                    time.sleep(1.2 * (attempt + 1))
                    continue
                if resp.status_code == 404:
                    return {}
                resp.raise_for_status()
                with self._lock:
                    self.consecutive_429 = 0
                return resp.json()
            except (requests.RequestException, ValueError):
                time.sleep(1.2 * (attempt + 1) + random.uniform(0.0, 0.5))
        return {}


def _slim_entity(ent: dict[str, Any]) -> dict[str, Any]:
    labels_raw = ent.get("labels") or {}
    aliases_raw = ent.get("aliases") or {}
    descs_raw = ent.get("descriptions") or {}
    sl_raw = ent.get("sitelinks") or {}
    claims = ent.get("claims") or {}

    labels = {
        lg: v["value"]
        for lg, v in labels_raw.items()
        if lg in ENTITY_LANGS and not lg.startswith("zh-") and isinstance(v, dict) and v.get("value")
    }
    aliases: dict[str, list[str]] = {}
    for lg, items in aliases_raw.items():
        if lg in ENTITY_LANGS and not lg.startswith("zh-") and isinstance(items, list):
            vals = [it["value"] for it in items if isinstance(it, dict) and it.get("value")]
            if vals:
                aliases[lg] = vals[:8]

    # Fold zh-* label/alias variants cleanly into zh so both Simplified and Traditional forms match
    zh_extra: list[str] = []
    for zlg in _ZH_LANG_VARIANTS:
        zv = labels_raw.get(zlg)
        if isinstance(zv, dict) and zv.get("value"):
            val = zv["value"]
            if "zh" not in labels:
                labels["zh"] = val
            elif val != labels["zh"] and val not in zh_extra:
                zh_extra.append(val)
        zals = aliases_raw.get(zlg)
        if isinstance(zals, list):
            for it in zals:
                if isinstance(it, dict) and it.get("value"):
                    val = it["value"]
                    if val != labels.get("zh") and val not in zh_extra:
                        zh_extra.append(val)
    if zh_extra:
        cur_zh = aliases.get("zh", [])
        for val in zh_extra:
            if val not in cur_zh:
                cur_zh.append(val)
        aliases["zh"] = cur_zh[:16]

    sl_by_lang: dict[str, str] = {}
    sl_titles: list[str] = []
    for k, v in sl_raw.items():
        if k in SITELINK_WIKIS and isinstance(v, dict) and v.get("title"):
            t = _strip_parens(v["title"])
            sl_titles.append(t)
            lg = "en" if k == "simplewiki" else k[:-4]
            sl_by_lang[lg] = t
    return {
        "labels": labels,
        "aliases": aliases,
        "desc_en": ((descs_raw.get("en") or {}).get("value") or "").strip(),
        "sitelink_count": len(sl_raw),
        "sl_titles": sl_titles,
        "sl_by_lang": sl_by_lang,
        "p31": _claims_ids(claims, "P31"),
        "p279": _claims_ids(claims, "P279"),
        "p21": _claims_ids(claims, "P21"),
        "p106": _claims_ids(claims, "P106"),
        "p27": _claims_ids(claims, "P27"),
        "p17": _claims_ids(claims, "P17"),
        "p411": _claims_ids(claims, "P411"),
    }


def fetch_entities_cached(
    qids: list[str],
    cache_path: Path,
    client: PoliteWikidataClient,
    workers: int = 4,
    require_sl_by_lang: bool = False,
    force_refresh: bool = False,
) -> dict[str, dict[str, Any]]:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cached: dict[str, dict[str, Any]] = {}
    if cache_path.exists():
        cached = json.loads(cache_path.read_text(encoding="utf-8"))

    if force_refresh:
        missing = sorted({q for q in qids if q})
    else:
        missing = sorted({
            q for q in qids
            if q and (q not in cached or (require_sl_by_lang and "sl_by_lang" not in cached[q]))
        })
    if not missing:
        return cached

    batches = [missing[i : i + 50] for i in range(0, len(missing), 50)]
    print(f"Fetching {len(missing):,} Wikidata entities in {len(batches)} batches ({cache_path.name})...", flush=True)
    t0 = time.time()

    def _work(batch: list[str]) -> dict[str, dict[str, Any]]:
        data = client.get_json({
            "action": "wbgetentities",
            "ids": "|".join(batch),
            "props": "labels|aliases|descriptions|claims|sitelinks",
            "format": "json",
        })
        out: dict[str, dict[str, Any]] = {}
        for q, ent in (data.get("entities") or {}).items():
            if not ent.get("missing"):
                out[q] = _slim_entity(ent)
        return out

    with ThreadPoolExecutor(max_workers=workers) as pool:
        futs = [pool.submit(_work, b) for b in batches]
        done = 0
        for fut in as_completed(futs):
            res = fut.result()
            cached.update(res)
            done += 1
            if done % 10 == 0 or done == len(batches):
                print(f"  {done}/{len(batches)} entity batches ({time.time() - t0:.1f}s)...", flush=True)
            if done % 20 == 0:
                cache_path.write_text(json.dumps(cached, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    cache_path.write_text(json.dumps(cached, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    return cached


def _fold_lang(raw: str, lg: str) -> str:
    if lg == "vi" and ("đ" in raw or "Đ" in raw):
        raw = raw.replace("đ", "d").replace("Đ", "d")
    elif lg == "zh":
        raw = fold_zh_t2s(raw)
    return fold_for_key(raw)


def _fold_vi(raw: str, is_vi: bool) -> str:
    if is_vi and ("đ" in raw or "Đ" in raw):
        raw = raw.replace("đ", "d").replace("Đ", "d")
    return fold_for_key(raw)


def _strip_article(s: str) -> list[str]:
    out = [s]
    for art in LEADING_ARTICLES:
        if s.startswith(art) and len(s) > len(art) + 2:
            out.append(s[len(art):].strip())
    # Hebrew definite article ה
    if re.match(r"^[\u05d0-\u05ea]", s):
        if s.startswith("ה") and len(s) >= 3:
            out.append(s[1:])
        elif not s.startswith("ה") and " " not in s and len(s) >= 2:
            out.append("ה" + s)
    # Arabic definite article ال
    if re.match(r"^[\u0600-\u06FF]", s):
        if s.startswith("ال") and len(s) >= 4:
            out.append(s[2:])
        elif not s.startswith("ال") and " " not in s and len(s) >= 2:
            out.append("ال" + s)
    return out


def _expand_word_morphology(w: str) -> set[str]:
    """Conservative, high-precision stems for single-word street tokens."""
    out: set[str] = {w}
    if len(w) < 4 or " " in w:
        return out
    # Romance/English plural stripping & adding
    if w.endswith("es") and len(w) >= 6:
        out.add(w[:-2])
        out.add(w[:-1])
    elif w.endswith("s") and len(w) >= 5 and not w.endswith(("ss", "us", "is", "as", "os")):
        out.add(w[:-1])
    elif w.endswith(("e", "a", "o", "i")) and len(w) >= 4:
        out.add(w + "s")
    # German compound stemmer & weak plurals (-en, -n, -e)
    if w.endswith("en") and len(w) >= 6:
        out.add(w[:-2])
    elif w.endswith("e") and len(w) >= 5:
        out.add(w[:-1])
        out.add(w + "n")
    # Slavic & Greek genitive inflections for single surname tokens
    if re.search(r"[a-z]$", w):
        out.add(w + "a")
    return out


def _gender_of(ent: dict[str, Any]) -> str | None:
    p21 = set(ent.get("p21") or [])
    if p21 & FEMALE_GENDERS:
        return "female"
    if p21 & MALE_GENDERS:
        return "male"
    return None


def _is_saint_prefixed(stem: str) -> bool:
    return any(stem == p.strip() or stem.startswith(p) for p in SAINT_PREFIXES)


def build_concept_stem_index(
    concepts: list[dict[str, Any]],
    entities: dict[str, dict[str, Any]],
) -> tuple[dict[str, tuple[str, int]], dict[str, dict[str, tuple[str, int]]], dict[str, dict[str, Any]]]:
    """Map folded norm_keys -> (concept_id, priority), scoping non-person labels strictly by language."""
    global_stems: dict[str, tuple[str, int]] = {}
    stem_by_lang: dict[str, dict[str, tuple[str, int]]] = defaultdict(dict)
    concept_meta: dict[str, dict[str, Any]] = {}

    def _put(target: dict[str, tuple[str, int]], stem: str, cid: str, prio: int) -> None:
        prev = target.get(stem)
        if prev is None or prio > prev[1]:
            target[stem] = (cid, prio)

    for c in concepts:
        cid = c["id"]
        primary_qid = c["qids"][0]
        prim_ent = entities.get(primary_qid, {})
        is_person = bool(c.get("is_person"))
        gender = _gender_of(prim_ent) if is_person else None
        concept_meta[cid] = {
            "id": cid,
            "label": c["label"],
            "qid": primary_qid,
            "qids": c["qids"],
            "theme": c["theme"],
            "is_person": is_person,
            "gender": gender,
        }

        explicit_set: set[str] = set()
        for raw in (c.get("extra_stems") or []) + (c.get("match_surnames") or []):
            f = fold_for_key(raw)
            if len(f) >= 2:
                explicit_set.add(f)

        req_saint = bool(c.get("require_saint_prefix"))
        base_prio = 100 + min(40, len(c["label"]))
        if req_saint:
            base_prio += 40

        for s in explicit_set:
            if not req_saint or _is_saint_prefixed(s):
                _put(global_stems, s, cid, base_prio + 50)

        for lg, stems_raw in (c.get("lang_stems") or {}).items():
            for raw in stems_raw:
                f = _fold_vi(raw, lg == "vi")
                if len(f) >= 2 and (not req_saint or _is_saint_prefixed(f)):
                    _put(stem_by_lang[lg], f, cid, base_prio + 45)

        if not c.get("strict_stems_only"):
            for q in c["qids"]:
                ent = entities.get(q)
                if not ent:
                    continue
                tagged_pool: list[tuple[str, str]] = []
                for lg, val in (ent.get("labels") or {}).items():
                    tagged_pool.append((lg, _strip_parens(val)))
                for lg, vals in (ent.get("aliases") or {}).items():
                    for val in vals:
                        tagged_pool.append((lg, _strip_parens(val)))
                for lg, t in (ent.get("sl_by_lang") or {}).items():
                    tagged_pool.append((lg, t))

                for lg, raw in tagged_pool:
                    f = _fold_lang(raw, lg)
                    if not f or len(f) < 2 or len(f) > 52 or f.isdigit():
                        continue
                    for variant in _strip_article(f):
                        if len(variant) < 2:
                            continue
                        if is_person:
                            v_toks = variant.split()
                            if all(len(t) == 1 for t in v_toks) and len(v_toks) < 3 and variant not in explicit_set:
                                continue
                            has_cjk_v = bool(_CJK_RE.search(variant))
                            if (len(variant) >= 3 or (has_cjk_v and len(variant) >= 2)) and (
                                has_cjk_v or " " in variant or any(variant == s or variant.startswith(s) for s in explicit_set)
                            ):
                                if not req_saint or _is_saint_prefixed(variant):
                                    target_p = stem_by_lang["zh"] if lg == "zh" else global_stems
                                    _put(target_p, variant, cid, base_prio)
                        else:
                            if len(variant.split()) > 2:
                                continue
                            forms = {variant}
                            if " " not in variant and not req_saint:
                                forms.update(_expand_word_morphology(variant))
                            for s in forms:
                                if len(s) < 2:
                                    continue
                                if req_saint and not _is_saint_prefixed(s):
                                    continue
                                if s in {"new", "old", "the", "van", "von", "san", "st", "la", "le", "de"} and s not in explicit_set:
                                    continue
                                target = global_stems if lg == "mul" else stem_by_lang[lg]
                                _put(target, s, cid, base_prio)

    return global_stems, stem_by_lang, concept_meta


_NATIVE_CYR_EL_PREF = (
    "улица", "вулиця", "вуліца", "вулица", "проспект", "праспект", "бульвар", "булевар",
    "переулок", "провулок", "завулак", "площадь", "площа", "плоштад", "шоссе", "шосе",
    "набережная", "набережна", "аллея", "алея", "проезд", "тупик", "узвіз", "майдан",
    "трг", "пут", "кеј", "οδός", "οδος", "λεωφόρος", "πλατεία", "ulice", "trida",
    "namesti", "náměstí", "třída",
)

_RULE_LANG_FALLBACK = {"hr": "sr", "bs": "sr", "sk": "cs", "be": "uk", "nb": "no", "nn": "no"}
_IS_FUSED_SUFFIXES = ("stígur", "stigur", "braut", "torg", "vegur", "gata", "hlíð", "hlid", "stræti", "garður")
_NON_LATIN_PRIMARY_LANGS = {
    "el", "ru", "uk", "bg", "mk", "he", "ar", "be", "fa",
    "th", "lo", "my", "km", "ka", "hy", "kk", "ky", "tg", "mn", "ps",
    "zh", "ja", "ko", "ur", "bn", "ne", "si", "ta", "dv", "dz",
}
_EL_TONOS_MAP = str.maketrans("άέήίόύώΐΰΆΈΉΊΌΎΏ", "αεηιουωιυΑΕΗΙΟΥΩ")

_SOUTH_SLAVIC_SPECIAL = {
    "beogradska": ["beograd"],
    "sarajevska": ["sarajevo"],
    "zagrebacka": ["zagreb"],
    "zagrebačka": ["zagreb"],
    "ljubljanska": ["ljubljana"],
    "kosovska": ["kosovo"],
    "istarska": ["istra"],
    "vukovarska": ["vukovar"],
    "durmitorska": ["durmitor"],
    "lovcenska": ["lovćen"],
    "lovćenska": ["lovćen"],
    "mojkovacka": ["mojkovac"],
    "mojkovačka": ["mojkovac"],
    "zeljeznicka": ["željeznica"],
    "željeznička": ["željeznica"],
    "zeleznicka": ["železnica"],
    "železnička": ["železnica"],
    "solska": ["šola"],
    "šolska": ["šola"],
    "radnicka": ["radnik"],
    "radnička": ["radnik"],
    "omladinska": ["omladina"],
    "partizanska": ["partizan"],
    "prvomajska": ["prvi maj"],
    "slobode": ["sloboda"],
    "vidovdanska": ["vidovdan"],
    "svetog save": ["sveti sava"],
    "београдска": ["београд"],
    "косовска": ["косово"],
    "карађорђева": ["карађорђе"],
    "радничка": ["радник"],
    "омладинска": ["омладина"],
    "железничка": ["железница"],
    "првомајска": ["први мај"],
    "светог саве": ["свети сава"],
}

_EAST_SLAVIC_SPECIAL = {
    "садова": ["сад"],
    "садовая": ["сад"],
    "вишнева": ["вишня"],
    "вишнёвая": ["вишня"],
    "шкільна": ["школа"],
    "школьная": ["школа"],
    "польова": ["поле"],
    "полевая": ["поле"],
    "сонячна": ["сонце"],
    "солнечная": ["солнце"],
    "залізнична": ["залізниця"],
    "молодіжна": ["молодь"],
    "козацька": ["козак"],
    "лісова": ["ліс"],
    "лесная": ["лес"],
    "центральна": ["центр"],
    "незалежності": ["незалежність"],
    "перемоги": ["перемога"],
    "победы": ["победа"],
    "дружби": ["дружба"],
    "миру": ["мир"],
    "мира": ["мир"],
}


def _strip_el_tonos(s: str) -> str:
    return unicodedata.normalize("NFC", s).translate(_EL_TONOS_MAP)


def _strip_street_wrappers(raw: str, langs: list[str], rules: dict[str, Any]) -> str:
    """Strip road-type prefixes, suffixes, connectors, and titles while preserving native script."""
    pref_list: list[str] = list(_NATIVE_CYR_EL_PREF)
    suf_list: list[str] = list(_NATIVE_CYR_EL_PREF) + ["g.", "pr.", "al."]
    fused_list: list[str] = list(_IS_FUSED_SUFFIXES) if "is" in langs else []
    conn_list: list[str] = ["имени", "ім.", "им.", "кнеза", "краља", "цара", "κνέζα"]
    title_list: list[str] = ["генерала", "маршала", "академика", "академіка", "професора", "св.", "святого"]

    eff_langs: list[str] = []
    for lg in langs:
        eff_langs.append(lg)
        fb = _RULE_LANG_FALLBACK.get(lg)
        if fb and fb not in eff_langs:
            eff_langs.append(fb)

    for lg in eff_langs:
        lr = rules.get(lg, {})
        pref_list.extend(lr.get("prefixes", []))
        suf_list.extend(lr.get("suffixes", []))
        fused_list.extend(lr.get("fused_suffixes", []))
        conn_list.extend(lr.get("connectors", []))
        title_list.extend(lr.get("titles", []))
        title_list.extend(lr.get("titles_multi", []))

    pref_list = sorted({p.lower() for p in pref_list if p}, key=len, reverse=True)
    suf_list = sorted({s.lower() for s in suf_list if s}, key=len, reverse=True)
    fused_list = sorted({s.lower() for s in fused_list if s}, key=len, reverse=True)
    conn_list = sorted({c.lower() for c in conn_list if c}, key=len, reverse=True)
    title_list = sorted({t.lower() for t in title_list if t}, key=len, reverse=True)

    cur = raw.lower()
    for _ in range(3):
        changed = False
        for p in pref_list:
            if cur.startswith(p + " "):
                cand = cur[len(p):].strip()
                if cand:
                    cur = cand
                    changed = True
                    break
        for c in conn_list:
            if c.endswith("'") and cur.startswith(c) and len(cur) > len(c) + 1:
                cur = cur[len(c):].strip()
                changed = True
            elif cur.startswith(c + " ") and len(cur) > len(c) + 2:
                cur = cur[len(c):].strip()
                changed = True
        if not changed:
            break

    for s in suf_list:
        if cur.endswith(" " + s) and len(cur) > len(s) + 2:
            cur = cur[: -(len(s) + 1)].strip()
            break

    for s in fused_list:
        if cur.endswith("-" + s) and len(cur) > len(s) + 3:
            cur = cur[: -(len(s) + 1)].strip()
            break
        if cur.endswith(s) and len(cur) >= len(s) + 3:
            cur = cur[: -len(s)].strip()
            if cur.endswith("-") and len(cur) >= 3:
                cur = cur[:-1].strip()
            break

    words = cur.split()
    if len(words) >= 2:
        for t in title_list:
            if cur.startswith(t + " "):
                rem = cur[len(t):].strip()
                if len(rem) >= 3:
                    cur = rem
                    break

    cur = re.sub(r"[-_/]+", " ", cur).strip()
    return re.sub(r"\s+", " ", cur).strip()


def _uninflect_south_slavic_token(tok: str, is_first: bool) -> list[str]:
    out: list[str] = []
    if tok.endswith(("ića", "iće", "ића", "иће")) and len(tok) >= 5:
        out.append(tok[:-1])
    elif tok.endswith(("a", "а")) and len(tok) >= 4:
        stem = tok[:-1]
        out.extend([stem, stem + ("о" if tok.endswith("а") else "o")])
    elif tok.endswith(("e", "е")) and len(tok) >= 3:
        stem = tok[:-1]
        c_o = stem + ("о" if tok.endswith("е") else "o")
        c_a = stem + ("а" if tok.endswith("е") else "a")
        if is_first:
            out.extend([c_o, c_a] if len(tok) == 3 else [c_a, c_o])
        else:
            out.append(c_a)
    elif tok.endswith(("og", "ог")) and len(tok) >= 5:
        out.append(tok[:-2] + ("и" if tok.endswith("ог") else "i"))
    return out


def _uninflect_east_slavic_token(tok: str, is_first: bool) -> list[str]:
    out: list[str] = []
    if tok.endswith(("ського", "цького", "ского", "цкого")) and len(tok) >= 7:
        out.append(tok[:-3] + "ий")
    elif tok.endswith(("ого", "его")) and len(tok) >= 5:
        out.append(tok[:-3] + "ий")
    elif tok.endswith(("енка",)) and len(tok) >= 6:
        out.append(tok[:-1] + "о")
    elif tok.endswith(("ова", "ева", "ина", "ына", "іва", "іна")) and len(tok) >= 5:
        out.append(tok[:-1])
    elif tok.endswith("і") and len(tok) >= 4:
        out.extend([tok[:-1] + "я", tok[:-1] + "а"])
    elif tok.endswith(("и", "ы")) and len(tok) >= 4:
        out.append(tok[:-1] + "а")
    elif tok.endswith("ка") and len(tok) >= 5 and not is_first:
        out.extend([tok[:-1] + "о", tok[:-1]])
    elif tok.endswith(("а", "я")) and len(tok) >= 4:
        out.extend([tok[:-1], tok[:-1] + "ь"] if tok.endswith("я") else [tok[:-1]])
    elif tok.endswith(("у", "ю")) and len(tok) >= 4:
        out.append(tok[:-1])
    return out


def _uninflect_west_slavic_token(tok: str, is_first: bool) -> list[str]:
    out: list[str] = []
    if tok.endswith(("skiego", "ckiego")) and len(tok) >= 7:
        out.append(tok[:-4] + "ki")
    elif tok.endswith("iego") and len(tok) >= 6:
        out.append(tok[:-4] + "i")
    elif tok.endswith(("skiej", "ckiej", "owej")) and len(tok) >= 5:
        out.append(tok[:-2] + "a")
    elif tok.endswith("ého") and len(tok) >= 6:
        out.append(tok[:-3] + "ý")
    elif tok.endswith("ové") and len(tok) >= 5:
        out.append(tok[:-1] + "á")
    elif tok.endswith("é") and len(tok) >= 4:
        out.append(tok[:-1] + "á")
    elif tok.endswith("y") and len(tok) >= 4 and is_first:
        out.append(tok[:-1] + "a")
    elif tok.endswith("a") and len(tok) >= 4:
        out.append(tok[:-1])
    return out


def _uninflect_greek_token(tok: str) -> list[str]:
    out: list[str] = []
    if tok.isascii():
        if tok.endswith(("onos", "oros")) and len(tok) >= 6:
            out.append(tok[:-2])
        elif tok.endswith("ous") and len(tok) >= 6:
            out.extend([tok[:-3] + "is", tok[:-3] + "es"])
        elif tok.endswith("ou") and len(tok) >= 4:
            out.append(tok[:-2] + "os")
        elif tok.endswith("eos") and len(tok) >= 5:
            out.extend([tok[:-3] + "i", tok[:-3] + "is"])
        elif tok.endswith("as") and len(tok) >= 4:
            out.append(tok[:-1])
        elif tok.endswith("is") and len(tok) >= 4:
            out.append(tok[:-1])
        elif tok.endswith("on") and len(tok) >= 5:
            out.extend([tok[:-2] + "es", tok[:-2] + "oi", tok[:-2] + "a"])
        elif tok.endswith("a") and len(tok) >= 4:
            out.append(tok + "s")
        return out

    if tok.endswith("κλέους") and len(tok) >= 7:
        out.append(tok[:-6] + "κλής")
    elif tok.endswith(("ωνος", "ονος", "ορος")) and len(tok) >= 6:
        out.append(tok[:-2])
    elif tok.endswith("ους") and len(tok) >= 5:
        out.append(tok[:-3] + "ης")
    elif tok.endswith("εως") and len(tok) >= 5:
        out.append(tok[:-3] + "η")
    elif tok.endswith("ου") and len(tok) >= 4:
        if tok == "μεγάλου":
            out.extend(["μέγας", "μεγάλος"])
        else:
            out.append(tok[:-2] + "ος")
    elif tok.endswith(("ας", "άς")) and len(tok) >= 4:
        out.append(tok[:-1])
    elif tok.endswith(("ης", "ής")) and len(tok) >= 4:
        out.append(tok[:-1])
    elif tok.endswith(("α", "ά")) and len(tok) >= 4:
        out.append(tok + "ς")
    elif tok.endswith(("η", "ή")) and len(tok) >= 4:
        out.append(tok + "ς")
    elif tok.endswith(("ων", "ών")) and len(tok) >= 5:
        out.extend([tok[:-2] + "ες", tok[:-2] + "οι", tok[:-2] + "α"])
    return out


def _generate_morphological_lemmas(cur: str, primary: str, langs: list[str]) -> list[str]:
    """Generate nominative/uninflected candidate lemmas for inflected Slavic/Baltic/Greek/etc. streets."""
    lemmas: list[str] = []

    def _add(val: str) -> None:
        v = re.sub(r"\s+", " ", val).strip()
        if v and len(v) >= 2 and v not in lemmas:
            lemmas.append(v)

    parts = cur.split()
    has_cyr = bool(re.search(r"[\u0400-\u04ff]", cur))
    lang_set = set(langs)

    # Hebrew leading definite article
    if primary == "he" and re.match(r"^ה[\u05d0-\u05ea]{2,}", cur):
        _add(cur[1:])

    # Strip leading single-letter initial (e.g. "v. kudirkos" -> "kudirkos", "j. basanavičiaus" -> "basanavičiaus")
    if len(parts) >= 2 and re.match(r"^[a-z\u00c0-\u024f\u0400-\u04ff]\.?$", parts[0]):
        no_init = " ".join(parts[1:])
        for sub in _generate_morphological_lemmas(no_init, primary, langs):
            _add(sub)
        _add(no_init)

    # Greek holiday date pattern (e.g. "25ης μαρτίου" -> "25 μαρτίου", "25η μαρτίου")
    if primary == "el":
        m_date = re.match(r"^(\d{1,2})ης\s+(.+)$", cur)
        if m_date:
            _add(f"{m_date.group(1)} {m_date.group(2)}")
            _add(f"{m_date.group(1)}η {m_date.group(2)}")

    # South Slavic (sr, hr, bs, sl, mk, bg)
    if primary in ("sr", "hr", "bs", "sl", "mk", "bg") or (lang_set & {"sr", "hr", "bs", "sl", "mk", "bg"}):
        if cur in _SOUTH_SLAVIC_SPECIAL:
            for sp in _SOUTH_SLAVIC_SPECIAL[cur]:
                _add(sp)
        if len(parts) == 1:
            w = parts[0]
            if w.endswith("jeva") and len(w) >= 6:
                _add(w[:-4])
            elif w.endswith(("ova", "eva", "ова", "ева")) and len(w) >= 6:
                stem = w[:-3]
                if stem.endswith("rn"):
                    _add(stem[:-2] + "ren")
                if stem.endswith("č"):
                    _add(stem[:-1] + "c")
                _add(stem)
                _add(stem + ("а" if has_cyr else "a"))
                _add(stem + ("о" if has_cyr else "o"))
            elif w.endswith(("ina", "ина")) and len(w) >= 5:
                _add(w[:-3] + ("а" if has_cyr else "a"))
            elif w.endswith(("ovska", "evska", "овска", "евска")) and len(w) >= 7:
                _add(w[:-3] + ("о" if has_cyr else "o"))
                _add(w[:-3])
            elif w.endswith(("ska", "ška", "čka", "cka", "ска", "чка")) and len(w) >= 6:
                _add(w[:-3] + ("а" if has_cyr else "a"))
                _add(w[:-3])
            for c in _uninflect_south_slavic_token(w, False):
                _add(c)
        elif len(parts) >= 2:
            per_tok = [_uninflect_south_slavic_token(p, i == 0) or [p] for i, p in enumerate(parts)]
            _add(" ".join(cands[0] for cands in per_tok))
            if len(parts) == 2 and len(per_tok[0]) > 1:
                _add(f"{per_tok[0][1]} {per_tok[1][0]}")

    # East Slavic (uk, ru, be or Cyrillic)
    if primary in ("uk", "ru", "be") or has_cyr:
        if cur in _EAST_SLAVIC_SPECIAL:
            for sp in _EAST_SLAVIC_SPECIAL[cur]:
                _add(sp)
        if len(parts) == 1:
            w = parts[0]
            if w.endswith(("ская", "цька", "ська")) and len(w) >= 7:
                _add(w[:-4])
            elif w.endswith(("ова", "ева", "на", "ая", "ое", "ий")) and len(w) >= 5:
                for c in _uninflect_east_slavic_token(w, False):
                    _add(c)
                _add(w[:-2])
            else:
                for c in _uninflect_east_slavic_token(w, False):
                    _add(c)
        elif len(parts) >= 2:
            per_tok = [_uninflect_east_slavic_token(p, i == 0) or [p] for i, p in enumerate(parts)]
            _add(" ".join(cands[0] for cands in per_tok))
            if len(parts) == 2 and len(per_tok[0]) > 1:
                _add(f"{per_tok[0][1]} {per_tok[1][0]}")

    # West Slavic (pl, cs, sk)
    if primary in ("pl", "cs", "sk") or (lang_set & {"pl", "cs", "sk"}):
        if len(parts) == 1:
            w = parts[0]
            if w.endswith(("čkova", "skova")) and len(w) >= 7:
                _add(w[:-4] + "ek")
                _add(w[:-3])
            elif w.endswith(("ova", "ová")) and len(w) >= 5:
                _add(w[:-3])
                _add(w[:-3] + "a")
            elif w.endswith("ého") and len(w) >= 6:
                _add(w[:-3] + "ý")
            elif w.endswith(("ná", "ní")) and len(w) >= 5:
                _add(w[:-2] + "a")
                _add(w[:-2])
            else:
                for c in _uninflect_west_slavic_token(w, False):
                    _add(c)
        elif len(parts) >= 2:
            per_tok = [_uninflect_west_slavic_token(p, i == 0) or [p] for i, p in enumerate(parts)]
            _add(" ".join(cands[0] for cands in per_tok))
            if len(parts) == 2 and len(per_tok[1]) > 1:
                _add(f"{per_tok[0][0]} {per_tok[1][1]}")

    # Latvian (lv)
    if primary == "lv":
        w = parts[-1]
        stem_pref = (" ".join(parts[:-1]) + " ") if len(parts) > 1 else ""
        if w.endswith("žņu") and len(w) >= 5:
            _add(stem_pref + w[:-3] + "zne")
        elif w.endswith("žu") and len(w) >= 4:
            _add(stem_pref + w[:-2] + "ze")
            _add(stem_pref + w[:-2] + "de")
            _add(stem_pref + w[:-2] + "zes")
            _add(stem_pref + w[:-2] + "des")
        elif w.endswith("šu") and len(w) >= 4:
            _add(stem_pref + w[:-2] + "tis")
            _add(stem_pref + w[:-2] + "sis")
            _add(stem_pref + w[:-2] + "ši")
        elif w.endswith("ņu") and len(w) >= 4:
            _add(stem_pref + w[:-2] + "ņš")
            _add(stem_pref + w[:-2] + "nis")
            _add(stem_pref + w[:-2] + "ne")
            _add(stem_pref + w[:-2] + "ņi")
        elif w.endswith("as") and len(w) >= 4:
            _add(stem_pref + w[:-1])
        elif w.endswith("es") and len(w) >= 4:
            _add(stem_pref + w[:-1])
        elif w.endswith("a") and len(w) >= 4:
            _add(stem_pref + w[:-1] + "s")
        elif w.endswith("u") and len(w) >= 4:
            _add(stem_pref + w[:-1] + "s")
            _add(stem_pref + w[:-1] + "a")
            _add(stem_pref + w[:-1] + "as")

    # Lithuanian (lt)
    if primary == "lt":
        w = parts[-1]
        stem_pref = (" ".join(parts[:-1]) + " ") if len(parts) > 1 else ""
        if w.endswith("čio") and len(w) >= 5:
            _add(stem_pref + w[:-3] + "tis")
        elif w.endswith("džio") and len(w) >= 6:
            _add(stem_pref + w[:-4] + "dis")
        elif w.endswith("iaus") and len(w) >= 6:
            _add(stem_pref + w[:-4] + "ius")
        elif w.endswith("io") and len(w) >= 4:
            _add(stem_pref + w[:-2] + "is")
        elif w.endswith("ės") and len(w) >= 4:
            _add(stem_pref + w[:-2] + "ė")
        elif w.endswith("os") and len(w) >= 4:
            _add(stem_pref + w[:-2] + "a")
        elif w.endswith("o") and len(w) >= 4:
            _add(stem_pref + w[:-1] + "as")
        elif w.endswith("ių") and len(w) >= 4:
            _add(stem_pref + w[:-2] + "ė")
            _add(stem_pref + w[:-2] + "ia")
        elif w.endswith("ų") and len(w) >= 4:
            _add(stem_pref + w[:-1] + "a")
            _add(stem_pref + w[:-1] + "as")

    # Greek (el) — both Greek script & ASCII romanized
    if primary == "el":
        if len(parts) == 1:
            for c in _uninflect_greek_token(parts[0]):
                _add(c)
                if not c.isascii():
                    _add(_strip_el_tonos(c))
        else:
            per_tok = [_uninflect_greek_token(p) or [p] for p in parts]
            cand1 = " ".join(cands[0] for cands in per_tok)
            _add(cand1)
            if not cand1.isascii():
                _add(_strip_el_tonos(cand1))
            if len(per_tok[0]) > 1:
                cand2 = " ".join([per_tok[0][1], *(c[0] for c in per_tok[1:])])
                _add(cand2)

    # Finnish (fi)
    if primary == "fi" and len(cur) >= 6 and cur.endswith("n"):
        _add(cur[:-1])

    # Estonian (et)
    if primary == "et" and len(parts) == 1 and len(cur) >= 4:
        if cur.endswith(("i", "a", "u")):
            _add(cur[:-1])
        elif cur.endswith("e"):
            _add(cur[:-1])
            _add(cur[:-1] + "k")

    # Icelandic (is)
    if primary == "is" and len(parts) == 1 and len(cur) >= 4:
        if cur.endswith("jar"):
            _add(cur[:-3] + "ur")
        elif cur.endswith("ar"):
            _add(cur[:-2])
        elif cur.endswith("u"):
            _add(cur[:-1] + "a")
        elif cur.endswith("a"):
            _add(cur[:-1] + "i")
        elif cur.endswith("s") and not cur.endswith("ss"):
            _add(cur[:-1])

    return lemmas


def _extract_clean_street_queries(disp: str, norm_key: str, langs: list[str], rules: dict[str, Any]) -> list[str]:
    """Preserve native diacritics & scripts while stripping street prefixes/suffixes + genitive lemmas first."""
    raw = unicodedata.normalize("NFC", disp.strip())
    raw = re.sub(r"\s*\([^)]*\)\s*$", "", raw).strip()
    primary = langs[0] if langs else ""

    segments: list[str] = []
    if " / " in raw:
        halves = [h.strip() for h in raw.split(" / ") if h.strip()]
        if len(halves) >= 2 and primary in _NON_LATIN_PRIMARY_LANGS and halves[0].isascii() and not halves[1].isascii():
            segments = [halves[1], halves[0]]
        else:
            segments = [halves[0]]
    elif " - " in raw:
        segments = [raw.split(" - ", 1)[0].strip()]
    else:
        segments = [raw]

    queries: list[str] = []
    cur_main = ""
    for idx, seg in enumerate(segments):
        seg_clean = re.sub(r"\s*\([^)]*\)\s*$", "", seg).strip()
        cur = _strip_street_wrappers(seg_clean, langs, rules)
        if len(cur) < 2:
            cur = norm_key
        if idx == 0:
            cur_main = cur
        for lem in _generate_morphological_lemmas(cur, primary, langs):
            if lem and lem not in queries:
                queries.append(lem)
        if cur and cur not in queries:
            queries.append(cur)

    if norm_key and fold_for_key(cur_main) != norm_key and norm_key not in queries:
        queries.append(norm_key)

    dedup: list[str] = []
    for q in queries:
        q = q.strip()
        if q and q not in dedup:
            dedup.append(q)
    return dedup[:5]


def search_street_candidates(
    queries: list[str],
    search_langs: list[str],
    cache: dict[str, list[str]],
    client: PoliteWikidataClient,
) -> list[str]:
    """Query `wbsearchentities` (cached per query|lang) and return deduplicated candidate QIDs."""
    langs_to_try = list(dict.fromkeys([*search_langs[:2], "en"]))
    found_qids: list[str] = []
    for q in queries[:2]:
        for lg in langs_to_try[:2]:
            ckey = f"{lg}|{q}"
            if ckey in cache:
                cands = cache[ckey]
            else:
                data = client.get_json({
                    "action": "wbsearchentities",
                    "search": q,
                    "language": lg,
                    "uselang": "en",
                    "type": "item",
                    "limit": 6,
                    "format": "json",
                })
                cands = [h["id"] for h in (data.get("search") or []) if h.get("id")]
                cache[ckey] = cands
            for qid in cands:
                if qid not in found_qids:
                    found_qids.append(qid)
            if len(found_qids) >= 6:
                break
        if len(found_qids) >= 6:
            break
    return found_qids[:8]


def _classify_linked_entity(ent: dict[str, Any], qid: str | None = None) -> tuple[str | None, str | None]:
    """Classify a verified Wikidata entity into (theme_id, gender)."""
    p31 = set(ent.get("p31") or [])
    p279 = set(ent.get("p279") or [])
    all_types = p31 | p279 | ({qid} if qid else set())
    desc = (ent.get("desc_en") or "").lower()

    if p31 & HUMAN_P31:
        gender = _gender_of(ent)
        p106 = set(ent.get("p106") or [])
        p411 = ent.get("p411") or []
        # Check strong political/statesman/military roles BEFORE beatification P411 or philosopher
        if any(k in desc for k in (
            "prime minister", "president", "king of", "queen of", "emperor", "empress",
            "monarch", "politician", "statesman", "marxist", "communist", "socialist",
            "revolutionary", "carabinieri", "general", "marshal", "commander",
            "military", "partisan", "independence", "mayor", "caliph", "sultan", "emir", "shah",
        )):
            return "leaders", gender
        if p411 or any(k in desc for k in ("saint", "apostle", "pope", "bishop", "rabbi", "theologian", "prophet", "archbishop", "biblical", "judge of israel", "imam", "ayatollah")):
            return "religion", gender
        if any(k in desc for k in ("physicist", "chemist", "mathematician", "astronomer", "cosmonaut", "astronaut", "biologist", "physician", "doctor", "inventor", "engineer", "scientist", "botanist", "nobel", "philosopher")):
            return "science", gender
        if any(k in desc for k in ("poet", "composer", "painter", "novelist", "writer", "author", "playwright", "dramatist", "musician", "singer", "pianist", "violinist", "sculptor", "architect", "artist")):
            return "arts", gender
        if any(k in desc for k in ("activist", "duke", "prince", "explorer", "navigator", "hero")):
            return "leaders", gender
        if p106 & SCI_OCC:
            return "science", gender
        if p106 & ART_OCC:
            return "arts", gender
        if p106 & LDR_OCC:
            return "leaders", gender
        if p106 & REL_OCC:
            return "religion", gender
        return "leaders", gender

    # Strict exact Wikidata class match FIRST before English description heuristics
    if all_types & P31_RELIGION:
        return "religion", None
    if all_types & P31_FLORA:
        return "flora", None
    if all_types & P31_GEOGRAPHY:
        return "geography", None
    if all_types & P31_CIVIC:
        return "civic", None
    if all_types & P31_NATURE:
        return "nature", None
    if all_types & P31_IDEALS:
        return "ideals", None
    if all_types & P31_LEADERS_EVENTS:
        return "leaders", None

    # Careful English description fallbacks (no bare "natural" or "school" or "sea" traps)
    if any(k in desc for k in ("church", "cathedral", "chapel", "monastery", "abbey", "mosque", "synagogue", "temple", "virgin mary")):
        return "religion", None
    if any(k in desc for k in ("genus of plants", "species of plant", "flowering plant", "botanical garden", "forest", "meadow", "orchard", "vineyard")):
        return "flora", None
    if any(k in desc for k in ("city in ", "town in ", "capital of ", "largest city of ", "capital and ", "region in ", "region of ", "municipality of ", "commune in ", "country in ", "province of ", "cardinal direction", "mountain range")):
        return "geography", None
    if any(k in desc for k in ("railway station", "school building", "educational institution", "university", "hospital", "bridge", "castle", "fortress", "windmill", "market", "factory", "harbor", "library", "museum", "theater", "theatre", "tower", "city hall", "town square", "stadium", "post office")):
        return "civic", None
    if any(k in desc for k in ("planet", "star", "constellation", "river in ", "lake in ", "mountain in ", "valley in ", "island in ", "genus of birds", "species of bird", "watercourse", "natural region")):
        return "nature", None
    if any(k in desc for k in ("liberty", "freedom", "independence", "republic", "constitution", "revolution", "public holiday", "national day", "commemoration", "anniversary of the liberation", "victory in europe")):
        return "ideals", None
    if any(k in desc for k in ("battle", "war ", "treaty", "military", "political party", "resistance", "armed forces", "dynasty")):
        return "leaders", None
    return None, None


def pick_best_entity_for_street(
    queries: list[str],
    norm_key: str,
    candidate_qids: list[str],
    entities: dict[str, dict[str, Any]],
    country_meta: dict[str, Any],
    disp: str = "",
    cc: str | None = None,
) -> tuple[str, dict[str, Any], str, str | None] | None:
    """Apply strict disambiguation guardrails to select the best Wikidata entity for a street."""
    target_qids = {
        country_meta["qid"],
        *(country_meta.get("hist_qids") or []),
        *(EXTRA_HIST_QIDS.get(cc or "", set())),
    }
    is_vn = cc == "VN"
    is_zh_cc = cc in _ZH_COUNTRIES

    def _fold_cc(val: str, lg: str = "") -> str:
        if is_zh_cc or lg == "zh":
            val = fold_zh_t2s(val)
        return _fold_vi(val, is_vn or lg == "vi")

    def _min_q_len(s: str) -> int:
        return 2 if _CJK_RE.search(s) else 3

    folded_queries: list[str] = []
    for q in queries:
        fq = _fold_cc(q)
        if fq and len(fq) >= _min_q_len(fq) and fq not in folded_queries:
            folded_queries.append(fq)
    if norm_key and len(norm_key) >= _min_q_len(norm_key) and norm_key not in folded_queries:
        folded_queries.append(norm_key)

    q0_folded = _fold_cc(queries[0]) if queries else norm_key
    is_single_word_street = bool(folded_queries) and all(len(fq.split()) == 1 and not _CJK_RE.search(fq) for fq in folded_queries)
    raw_tail = (queries[-1] if queries else norm_key).strip().lower()
    non_person_adj = (
        " " not in raw_tail
        and (
            raw_tail.endswith(("ská", "ska", "ška", "čka", "cka", "ская", "ська", "цька", "ая", "яя", "ná", "ní"))
            or raw_tail in {"lange", "grote", "korte", "nieuwe", "oude", "groen", "alte", "neue", "breite", "hohe", "kurze"}
            or (cc == "PL" and raw_tail.endswith("owa"))
            or (cc in ("CZ", "SK") and raw_tail.endswith(("á", "ká", "chá")) and not raw_tail.endswith("ová"))
        )
    )

    allowed_langs = set(country_meta.get("search_langs") or []) | {"en", "mul"}
    if "sr" in allowed_langs or "hr" in allowed_langs or "bs" in allowed_langs:
        allowed_langs |= {"sr", "hr", "bs"}
    if "sk" in allowed_langs or "cs" in allowed_langs:
        allowed_langs |= {"cs", "sk"}
    if "uk" in allowed_langs or "be" in allowed_langs:
        allowed_langs.add("ru")

    acr_src = disp or (queries[0] if queries else "")
    has_upper_acronym = any(t.isupper() and 2 <= len(t) <= 5 for t in re.findall(r"[A-Za-z]+", acr_src))

    demonyms = COUNTRY_DEMONYMS.get(cc or "", ())
    settlement_p31 = {"Q515", "Q1549591", "Q484170", "Q532", "Q486972"}
    best: tuple[float, str, dict[str, Any], str, str | None] | None = None

    for rank_idx, qid in enumerate(candidate_qids):
        if qid in BLOCKED_QIDS:
            continue
        ent = entities.get(qid)
        if not ent:
            continue
        p31 = set(ent.get("p31") or [])
        if p31 & BLOCKED_P31:
            continue

        sl = int(ent.get("sitelink_count") or 0)
        is_human = bool(p31 & HUMAN_P31)
        country_links = set(ent.get("p27") or []) | set(ent.get("p17") or [])
        desc_l = (ent.get("desc_en") or "").lower()
        in_country = bool(country_links & target_qids) or any(dem in desc_l for dem in demonyms)

        if is_human and is_single_word_street:
            if non_person_adj:
                continue
            is_living_modern = bool(re.search(r"\bborn\s+(19[4-9]\d|20\d\d)\b", desc_l)) or any(
                k in desc_l for k in ("prince of wales", "heir apparent", "eldest child of", "since 202")
            )
            if is_living_modern:
                continue
            if any(k in desc_l for k in SINGLE_WORD_BLOCKED_PERSON_DESC) and not any(
                k in desc_l for k in HISTORICAL_ROLE_KEEP
            ):
                continue
            min_sl = 15 if in_country else 130
        else:
            min_sl = 5 if (is_human and in_country) else (9 if is_human else 11)
        if sl < min_sl:
            continue

        # Reject ambiguous settlements unless very famous or strongly country-matched
        if ("Q532" in p31 or "Q486972" in p31) and sl < 22:
            continue

        # Collect language-scoped, acronym- & comma-filtered labels, aliases, sitelinks for fidelity check
        ent_forms: set[str] = set()
        label_forms: set[str] = set()
        for lg, val in (ent.get("labels") or {}).items():
            if lg in allowed_langs:
                fv = _fold_cc(_strip_parens(val), lg)
                if fv:
                    ent_forms.add(fv)
                    label_forms.add(fv)
        for lg, vals in (ent.get("aliases") or {}).items():
            if lg not in allowed_langs:
                continue
            for val in vals:
                if "," in val:
                    continue
                stripped = _strip_parens(val)
                if len(stripped) <= 4 and sum(ch.isupper() for ch in stripped) >= 2 and not has_upper_acronym:
                    continue
                fv = _fold_cc(stripped, lg)
                if fv:
                    ent_forms.add(fv)
        sl_by_lang = ent.get("sl_by_lang")
        if sl_by_lang:
            for lg, t in sl_by_lang.items():
                if lg in allowed_langs:
                    fv = _fold_cc(t, lg)
                    if fv:
                        ent_forms.add(fv)
                        label_forms.add(fv)
        else:
            for t in (ent.get("sl_titles") or [])[:10]:
                fv = _fold_cc(t)
                if fv:
                    ent_forms.add(fv)
                    label_forms.add(fv)

        canon_label = fold_for_key(
            _strip_parens((ent.get("labels") or {}).get("en") or (ent.get("labels") or {}).get("mul") or "")
        )
        canon_toks = canon_label.split()

        matched = False
        exact_hit = False
        primary_hit = False
        for fq in folded_queries:
            fq_toks = fq.split()
            # Prevent single-token given names (e.g. "Indira") from matching reversed/partial full-person aliases
            if (
                is_human
                and len(fq_toks) == 1
                and len(canon_toks) >= 2
                and fq_toks[0] == canon_toks[0]
                and fq_toks[0] != canon_toks[-1]
            ):
                continue
            if fq in ent_forms:
                matched = True
                exact_hit = True
                if fq == q0_folded:
                    primary_hit = True
                break
            if is_human and len(fq_toks) == 1 and len(fq_toks[0]) >= 5:
                w = fq_toks[0]
                for ef in label_forms:
                    ef_toks = ef.split()
                    if not ef_toks:
                        continue
                    last = ef_toks[-1]
                    if last in EPITHET_TOKENS:
                        continue
                    if (
                        last == w
                        or (in_country and sl >= 15 and len(w) >= 6 and last == w[:-1])
                    ):
                        matched = True
                        if fq == q0_folded:
                            primary_hit = True
                        break
            elif len(fq_toks) >= 2:
                for ef in ent_forms:
                    ef_toks = ef.split()
                    if is_human:
                        hit = all(
                            t in ef_toks or (len(t) >= 5 and any(et.startswith(t[:5]) for et in ef_toks))
                            for t in fq_toks
                        )
                    else:
                        hit = all(t in ef_toks for t in fq_toks) and all(
                            (et in fq_toks or et in _NON_HUMAN_FILLER_TOKENS) for et in ef_toks
                        )
                    if hit:
                        matched = True
                        if fq == q0_folded:
                            primary_hit = True
                        break
            if matched:
                break

        if not matched:
            continue

        # Reject foreign settlements that only match non-primary inflected forms (e.g. EE Lille -> Lille city)
        if not in_country and not primary_hit and (p31 & settlement_p31):
            continue

        theme, gender = _classify_linked_entity(ent, qid)
        if not theme:
            continue

        score = float(sl) * (1.0 / (1.0 + 0.15 * rank_idx))
        if in_country:
            score *= 4.0
        if primary_hit:
            score *= 2.0
        if exact_hit:
            score *= 1.6
        if is_human:
            score *= 1.35

        if best is None or score > best[0]:
            best = (score, qid, ent, theme, gender)

    if best is None:
        return None
    _, qid, ent, theme, gender = best
    return qid, ent, theme, gender


def main() -> None:
    parser = argparse.ArgumentParser(description="Build Wikidata universal concepts, themes & gender layer")
    parser.add_argument("--top-n", type=int, default=250, help="Top recurring unified streets/entities per country for Stage 2 linking")
    parser.add_argument("--workers", type=int, default=4, help="Concurrent entity batch workers")
    parser.add_argument("--all-stage2b", action="store_true", help="Run Stage 2B search across all 77 countries instead of inflected/low-coverage focus")
    parser.add_argument("--refresh-concepts", action="store_true", help="Force refresh cached universal concept entities from Wikidata")
    args = parser.parse_args()

    t0 = time.time()
    countries_cfg = json.loads(COUNTRIES_CFG_PATH.read_text(encoding="utf-8"))
    concepts_cfg = json.loads(CONCEPTS_CFG_PATH.read_text(encoding="utf-8"))
    summary = json.loads(SUMMARY_PATH.read_text(encoding="utf-8"))
    rules = load_lang_rules()

    themes_meta = concepts_cfg["themes_meta"]
    countries_meta = concepts_cfg["countries_meta"]
    concepts = concepts_cfg["concepts"]
    cfg_by_cc = {c["code"]: c for c in countries_cfg["countries"]}
    benchmark_codes = {c["code"] for c in countries_cfg["countries"] if c.get("is_benchmark")}

    client = PoliteWikidataClient(min_interval=0.07)

    # ---- STAGE 1: Top-Down Universal Concepts ----
    concept_qids = [q for c in concepts for q in c["qids"]]
    concept_entities = fetch_entities_cached(
        concept_qids,
        CONCEPT_ENTITIES_CACHE,
        client,
        workers=args.workers,
        require_sl_by_lang=True,
        force_refresh=args.refresh_concepts,
    )
    global_stems, stem_by_lang, concept_meta = build_concept_stem_index(concepts, concept_entities)
    qid_to_s1_cid: dict[str, str] = {}
    for cid, cinfo in concept_meta.items():
        for q in cinfo["qids"]:
            qid_to_s1_cid.setdefault(q, cid)
    print(
        f"Stage 1 ready: {len(concepts)} curated concepts -> "
        f"{len(global_stems):,} global + {sum(len(m) for m in stem_by_lang.values()):,} lang-scoped stems.",
        flush=True,
    )

    # Load all search indices once
    search_by_cc: dict[str, dict[str, Any]] = {}
    for cs in summary["countries"]:
        cc = cs["code"]
        search_by_cc[cc] = json.loads((SEARCH_DIR / f"{cc}.json").read_text(encoding="utf-8"))

    # Match concepts across all countries with deduplicated union of city_idxs
    concept_country_matches: dict[str, dict[str, tuple[str, str, int]]] = defaultdict(dict)
    street_stage1_map: dict[tuple[str, str], str] = {}
    stage1_city_unions: dict[tuple[str, str], set[int]] = {}
    stage1_best_repr: dict[tuple[str, str], tuple[str, str]] = {}
    matched_cids_by_cc: dict[str, set[str]] = defaultdict(set)

    for cc, idx in search_by_cc.items():
        cc_langs = set(cfg_by_cc[cc]["languages"]) | set(countries_meta[cc]["search_langs"])
        if "en" not in cfg_by_cc[cc]["languages"]:
            cc_langs.discard("en")
        if "no" in cc_langs or "nb" in cc_langs or "nn" in cc_langs:
            cc_langs |= {"no", "nb", "nn"}
        if cc in ("AT", "CH"):
            cc_langs.add("de")
        stem_dicts = [global_stems, *(stem_by_lang[lg] for lg in sorted(cc_langs) if lg in stem_by_lang)]

        city_unions: dict[str, set[int]] = defaultdict(set)
        best_repr: dict[str, tuple[int, str, str]] = {}

        for key, val in idx["streets"].items():
            disp, _n_cit, city_idxs = val[0], val[1], val[2]
            aliases = val[3] if len(val) >= 4 and isinstance(val[3], list) else []
            cand_keys = [key, *aliases]
            chosen: tuple[str, int] | None = None
            for ck in cand_keys:
                if cc == "FI" and ck == "back":
                    continue
                if cc in ("LV", "LT") and ck in ("saule", "saules"):
                    chosen = ("sun", 999)
                    break
                for sd in stem_dicts:
                    hit = sd.get(ck)
                    if hit and (chosen is None or hit[1] > chosen[1]):
                        chosen = hit
            if chosen is None:
                continue
            cid = chosen[0]
            street_stage1_map[(cc, key)] = cid
            city_unions[cid].update(city_idxs)
            prev = best_repr.get(cid)
            if prev is None or len(city_idxs) > prev[0]:
                best_repr[cid] = (len(city_idxs), disp, key)

        for cid, cset in city_unions.items():
            _, best_disp, best_key = best_repr[cid]
            if cc not in benchmark_codes:
                concept_country_matches[cid][cc] = (best_disp, best_key, len(cset))
            stage1_city_unions[(cc, cid)] = set(cset)
            stage1_best_repr[(cc, cid)] = (best_disp, best_key)
            matched_cids_by_cc[cc].add(cid)

    # Build universal_concepts sorted by (n_countries DESC, total_cities DESC)
    universal_concepts: list[dict[str, Any]] = []
    for cid, cinfo in concept_meta.items():
        by_cc_raw = concept_country_matches.get(cid, {})
        if len(by_cc_raw) < 2:
            continue
        sorted_cc = sorted(by_cc_raw.items(), key=lambda kv: (-kv[1][2], kv[0]))
        total_cities = sum(v[2] for v in by_cc_raw.values())
        universal_concepts.append({
            "id": cid,
            "label": cinfo["label"],
            "qid": cinfo["qid"],
            "theme": cinfo["theme"],
            "gender": cinfo["gender"],
            "n_countries": len(by_cc_raw),
            "total_cities": total_cities,
            "by_country": {cc: [disp, key, cnt] for cc, (disp, key, cnt) in sorted_cc},
        })
    universal_concepts.sort(key=lambda x: (-x["n_countries"], -x["total_cities"], x["label"]))
    print(
        f"Stage 1 matched {len(universal_concepts)} universal concepts across ≥2 countries "
        f"(top: {universal_concepts[0]['label']} in {universal_concepts[0]['n_countries']}c / {universal_concepts[0]['total_cities']:,} cities).",
        flush=True,
    )

    # ---- STAGE 2: Bottom-Up Top-N National Entity Linking ----
    search_cache: dict[str, list[str]] = {}
    if STREET_SEARCH_CACHE.exists():
        search_cache = json.loads(STREET_SEARCH_CACHE.read_text(encoding="utf-8"))
    before_cache_size = len(search_cache)

    top_items_by_cc: dict[str, list[tuple[str, str, set[int], list[str], str | None]]] = {}
    search_jobs: list[tuple[str, str, list[str], list[str]]] = []

    for cs in summary["countries"]:
        cc = cs["code"]
        idx = search_by_cc[cc]
        min_occ = 2 if idx["cities_count"] < 15 else 3
        langs = cfg_by_cc[cc]["languages"]
        s_langs = countries_meta[cc]["search_langs"]

        # Unify Stage-1 variants by concept before slicing [: args.top_n]
        cands: list[tuple[int, str, str, set[int], str | None]] = []
        for cid in sorted(matched_cids_by_cc.get(cc, ())):
            cset = stage1_city_unions[(cc, cid)]
            if len(cset) >= min_occ:
                bdisp, bkey = stage1_best_repr[(cc, cid)]
                cands.append((len(cset), bkey, bdisp, set(cset), cid))
        for k, v in idx["streets"].items():
            if (cc, k) not in street_stage1_map and v[1] >= min_occ:
                cands.append((v[1], k, v[0], set(v[2]), None))
        cands.sort(key=lambda x: (-x[0], x[1]))
        cands = cands[: args.top_n]

        items_list: list[tuple[str, str, set[int], list[str], str | None]] = []
        for _n_cit, k, disp, city_set, s1_cid in cands:
            if s1_cid is not None:
                items_list.append((k, disp, city_set, [], s1_cid))
            else:
                queries = _extract_clean_street_queries(disp, k, langs, rules)
                items_list.append((k, disp, city_set, queries, None))
                search_jobs.append((cc, k, queries, s_langs))
        top_items_by_cc[cc] = items_list

    # Fast Stage 2A: resolve exact native Wikipedia article titles in batches of 25 (with redirects)
    cache_updated = False

    def _stage2a_langs(s_langs: list[str], queries: list[str]) -> list[str]:
        lg0 = s_langs[0] if s_langs else "en"
        out = [lg0]
        if lg0 == "bs":
            for alt in ("hr", "sr"):
                if alt in s_langs and alt not in out:
                    out.append(alt)
        if lg0 == "sr" and any(not re.search(r"[\u0400-\u04ff]", q) for q in queries):
            for alt in ("hr", "bs"):
                if alt not in out:
                    out.append(alt)
        if lg0 == "el" and any(q.isascii() for q in queries) and "en" not in out:
            out.append("en")
        return out

    wp_by_lang: dict[str, set[str]] = defaultdict(set)
    for cc, k, queries, s_langs in search_jobs:
        for lg in _stage2a_langs(s_langs, queries):
            for q in queries[:4]:
                if lg == "en" and not q.isascii():
                    continue
                if f"wp|{lg}|{q}" not in search_cache:
                    wp_by_lang[lg].add(q)

    wp_client = PoliteWikidataClient(min_interval=0.06)
    if wp_by_lang:
        print(f"Stage 2A resolving exact native Wikipedia titles in batches across {len(wp_by_lang)} languages...", flush=True)
        for lg, titles_set in sorted(wp_by_lang.items()):
            titles_list = sorted(titles_set)
            print(f"  Stage 2A {lg}: {len(titles_list):,} titles", flush=True)
            api_lg = "no" if lg in ("nb", "nn") else lg
            wp_url = f"https://{api_lg}.wikipedia.org/w/api.php"
            for i in range(0, len(titles_list), 25):
                if i % 250 == 0:
                    print(f"  Stage 2A {lg}: {i}/{len(titles_list)}", flush=True)
                batch = titles_list[i : i + 25]
                t_map: dict[str, str] = {}
                for t in batch:
                    tt = t.title()
                    t_map[tt] = t
                    # Also handle lowercase particles like "Charles de Gaulle", "Leonardo da Vinci"
                    if " " in t:
                        smart = " ".join(
                            w if (idx > 0 and w in ("de", "da", "do", "dos", "das", "del", "della", "di", "du", "des", "van", "von", "der", "den", "la", "le", "el", "y", "e", "i", "v", "u", "na", "and", "of", "the")) else w.title()
                            for idx, w in enumerate(t.split())
                        )
                        if smart != tt:
                            t_map[smart] = t
                data = wp_client.get_json(
                    {
                        "action": "query",
                        "prop": "pageprops",
                        "ppprop": "wikibase_item",
                        "redirects": 1,
                        "titles": "|".join(t_map.keys()),
                        "format": "json",
                    },
                    url=wp_url,
                )
                if not data or data.get("error"):
                    continue
                qdata = data.get("query") or {}
                norm_map = {n["from"]: n["to"] for n in (qdata.get("normalized") or [])}
                redir_map = {r["from"]: r["to"] for r in (qdata.get("redirects") or [])}
                title_to_qid: dict[str, str] = {}
                for p in (qdata.get("pages") or {}).values():
                    qid = (p.get("pageprops") or {}).get("wikibase_item")
                    if qid and p.get("title"):
                        title_to_qid[p["title"]] = qid
                found_for_orig: dict[str, str] = {}
                for req_t, orig_q in t_map.items():
                    if orig_q in found_for_orig:
                        continue
                    cur_t = norm_map.get(req_t, req_t)
                    for _ in range(3):
                        if cur_t in redir_map:
                            cur_t = redir_map[cur_t]
                        else:
                            break
                    qid = title_to_qid.get(cur_t)
                    if qid:
                        found_for_orig[orig_q] = qid
                for orig_q in batch:
                    search_cache[f"wp|{lg}|{orig_q}"] = [found_for_orig[orig_q]] if orig_q in found_for_orig else []
                cache_updated = True
            # Checkpoint per language: a hang/kill must not lose hours.
            if cache_updated:
                STREET_SEARCH_CACHE.write_text(
                    json.dumps(search_cache, ensure_ascii=False, separators=(",", ":")),
                    encoding="utf-8",
                )
        if cache_updated:
            STREET_SEARCH_CACHE.write_text(
                json.dumps(search_cache, ensure_ascii=False, separators=(",", ":")),
                encoding="utf-8",
            )

    def _collect_cands(queries: list[str], s_langs: list[str], linked_map: dict[str, dict[str, Any]]) -> list[str]:
        ws_langs = list(dict.fromkeys([*_stage2a_langs(s_langs, queries), *s_langs[:2], "en"]))[:4]
        raw_cands: list[str] = []
        for q in queries[:4]:
            for lg in _stage2a_langs(s_langs, queries):
                for qid in search_cache.get(f"wp|{lg}|{q}", []):
                    if qid not in raw_cands:
                        raw_cands.append(qid)
            for lg in ws_langs:
                for qid in search_cache.get(f"{lg}|{q}", []):
                    if qid not in raw_cands:
                        raw_cands.append(qid)
                for qid in search_cache.get(f"wps|{lg}|{q}", []):
                    if qid not in raw_cands:
                        raw_cands.append(qid)

        # Prioritize candidates that are NOT already known to be blocked (Q79007 streets, Q4167410 disambig, etc.)
        good: list[str] = []
        fallback: list[str] = []
        for qid in raw_cands:
            if qid in BLOCKED_QIDS:
                continue
            ent = linked_map.get(qid)
            if ent and (set(ent.get("p31") or []) & BLOCKED_P31):
                fallback.append(qid)
            else:
                good.append(qid)
        return (good + fallback)[:12]

    # Pre-fetch Stage 2A + already cached QIDs to avoid unnecessary Stage 2B searches on resolved streets
    pre_qids: set[str] = set()
    for cc, k, queries, s_langs in search_jobs:
        pre_qids.update(_collect_cands(queries, s_langs, {}))
    linked_entities = fetch_entities_cached(
        sorted(pre_qids),
        LINKED_ENTITIES_CACHE,
        client,
        workers=args.workers,
    )

    # Compute provisional per-country coverage to scope polite Stage 2B searches
    prov_cls_by_cc: dict[str, int] = defaultdict(int)
    unresolved_jobs: list[tuple[str, str, list[str], list[str]]] = []
    for cc, items in top_items_by_cc.items():
        for k, disp, _city_set, queries, s1_cid in items:
            if s1_cid is not None:
                prov_cls_by_cc[cc] += 1
            else:
                s_langs = countries_meta[cc]["search_langs"]
                cands = _collect_cands(queries, s_langs, linked_entities)
                if pick_best_entity_for_street(queries, k, cands, linked_entities, countries_meta[cc], disp=disp, cc=cc) is not None:
                    prov_cls_by_cc[cc] += 1
                else:
                    unresolved_jobs.append((cc, k, queries, s_langs))

    prov_pct_by_cc = {
        cc: round(prov_cls_by_cc[cc] / max(1, len(items)) * 100.0, 1)
        for cc, items in top_items_by_cc.items()
    }
    INFLECTED_STAGE2B_LANGS = {
        "sr", "hr", "bs", "sl", "cs", "sk", "pl", "uk", "ru", "be",
        "lv", "lt", "et", "el", "fi", "is", "bg", "mk",
    }

    # Deduplicate remaining Stage 2B jobs: 1 polite Wikipedia search call per unresolved query (+1 wbsearchentities fallback only if empty)
    cache_lock = threading.Lock()
    uncached_map: dict[tuple[str, str], tuple[str, str]] = {}
    for cc, _, queries, s_langs in unresolved_jobs:
        lg0 = s_langs[0] if s_langs else "en"
        prov_pct = prov_pct_by_cc.get(cc, 0.0)
        eligible = (
            args.all_stage2b
            or (prov_pct < 55.0 and lg0 in INFLECTED_STAGE2B_LANGS)
            or prov_pct < 38.0
        )
        if not eligible:
            continue
        q0 = queries[0] if queries else ""
        if not q0:
            continue
        if lg0 == "sr" and not re.search(r"[\u0400-\u04ff]", q0):
            s_lg = "hr"
        elif lg0 == "el" and q0.isascii():
            s_lg = "en"
        else:
            s_lg = lg0
        if f"wps|{s_lg}|{q0}" not in search_cache:
            uncached_map[(s_lg, q0)] = (s_lg, q0)

    uncached_jobs = list(uncached_map.values())
    if uncached_jobs:
        print(
            f"Stage 2B polite search for {len(uncached_jobs):,} remaining inflected/low-coverage streets...",
            flush=True,
        )
        t_s2 = time.time()
        wp_s2b_client = PoliteWikidataClient(min_interval=0.22)
        wd_s2b_client = PoliteWikidataClient(min_interval=0.22)

        def _wp_search(lg: str, q: str) -> list[str]:
            nonlocal cache_updated
            ckey = f"wps|{lg}|{q}"
            with cache_lock:
                cands = search_cache.get(ckey)
            if cands is not None:
                return cands
            api_lg = "no" if lg in ("nb", "nn") else lg
            wp_url = f"https://{api_lg}.wikipedia.org/w/api.php"
            data = wp_s2b_client.get_json(
                {
                    "action": "query",
                    "generator": "search",
                    "gsrsearch": q,
                    "gsrlimit": 5,
                    "prop": "pageprops",
                    "ppprop": "wikibase_item",
                    "redirects": 1,
                    "format": "json",
                },
                url=wp_url,
            )
            if not data or data.get("error"):
                return []
            pages = sorted(
                (data.get("query") or {}).get("pages", {}).values(),
                key=lambda p: p.get("index", 999),
            )
            cands = []
            for p in pages:
                qid = (p.get("pageprops") or {}).get("wikibase_item")
                if qid and qid not in cands:
                    cands.append(qid)
            with cache_lock:
                search_cache[ckey] = cands
                cache_updated = True
            return cands

        def _wd_search(lg: str, q: str) -> list[str]:
            nonlocal cache_updated
            ckey = f"{lg}|{q}"
            with cache_lock:
                cands = search_cache.get(ckey)
            if cands is not None:
                return cands
            data = wd_s2b_client.get_json({
                "action": "wbsearchentities",
                "search": q,
                "language": lg,
                "uselang": "en",
                "type": "item",
                "limit": 6,
                "format": "json",
            })
            if not data or data.get("error"):
                return []
            cands = [h["id"] for h in (data.get("search") or []) if h.get("id")]
            with cache_lock:
                search_cache[ckey] = cands
                cache_updated = True
            return cands

        def _search_task(job: tuple[str, str]) -> list[str]:
            s_lg, q0 = job
            found = _wp_search(s_lg, q0)
            if not found and f"{s_lg}|{q0}" not in search_cache:
                found = _wd_search(s_lg, q0)
            return found

        with ThreadPoolExecutor(max_workers=2) as pool:
            futs = [pool.submit(_search_task, job) for job in uncached_jobs]
            done = 0
            for fut in as_completed(futs):
                fut.result()
                done += 1
                if done % 100 == 0 or done == len(uncached_jobs):
                    print(f"  Searched {done}/{len(uncached_jobs)} streets ({time.time() - t_s2:.1f}s)...", flush=True)
                    with cache_lock:
                        STREET_SEARCH_CACHE.write_text(
                            json.dumps(search_cache, ensure_ascii=False, separators=(",", ":")),
                            encoding="utf-8",
                        )
        if wp_s2b_client.max_consecutive_429 > 0 or wd_s2b_client.max_consecutive_429 > 0:
            print(
                f"Stage 2B 429 summary: wp_max_consec={wp_s2b_client.max_consecutive_429}, "
                f"wd_max_consec={wd_s2b_client.max_consecutive_429}",
                flush=True,
            )

    if cache_updated or len(search_cache) != before_cache_size:
        STREET_SEARCH_CACHE.write_text(
            json.dumps(search_cache, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )

    # Gather all candidate QIDs (Wikipedia batch + wbsearchentities + Wikipedia search) and batch-fetch wbgetentities
    cand_qids_needed: set[str] = set()
    street_cands: dict[tuple[str, str], list[str]] = {}
    for cc, k, queries, s_langs in search_jobs:
        cands = _collect_cands(queries, s_langs, linked_entities)
        street_cands[(cc, k)] = cands
        cand_qids_needed.update(cands)

    linked_entities = fetch_entities_cached(
        sorted(cand_qids_needed),
        LINKED_ENTITIES_CACHE,
        client,
        workers=args.workers,
    )
    # Recompute prioritized candidate list once new entities are loaded
    for cc, k, queries, s_langs in search_jobs:
        street_cands[(cc, k)] = _collect_cands(queries, s_langs, linked_entities)

    # ---- STAGE 3: Disambiguate, Classify, Aggregate Profiles, Gender & Global People ----
    theme_ids = [t["id"] for t in themes_meta]
    country_profiles: list[dict[str, Any]] = []
    gender_balance: list[dict[str, Any]] = []

    # Track merged humans by Wikidata QID across Stage 1 + Stage 2
    people_agg: dict[str, dict[str, Any]] = {}

    total_eval = 0
    total_cls = 0

    for cs in summary["countries"]:
        cc = cs["code"]
        cname = cs["name"]
        is_bench = bool(cs.get("is_benchmark") or cc in benchmark_codes)
        cmeta = countries_meta[cc]
        items = top_items_by_cc[cc]

        theme_weights: dict[str, int] = {tid: 0 for tid in theme_ids}
        theme_counts: dict[str, int] = {tid: 0 for tid in theme_ids}
        top_by_theme: dict[str, list[list[Any]]] = {tid: [] for tid in theme_ids}

        merged_entities: dict[str, dict[str, Any]] = {}
        seen_humans_qid: dict[str, dict[str, Any]] = {}
        n_cls = 0

        for k, disp, city_set, queries, s1_cid in items:
            resolved_theme: str | None = None
            resolved_qid: str | None = None
            resolved_label: str | None = None
            resolved_gender: str | None = None
            is_human = False
            from_s1 = False
            item_cities = set(city_set)

            if s1_cid is not None:
                cinfo = concept_meta[s1_cid]
                resolved_theme = cinfo["theme"]
                resolved_qid = cinfo["qid"]
                resolved_label = cinfo["label"]
                is_human = cinfo["is_person"]
                resolved_gender = cinfo["gender"]
                from_s1 = True
            else:
                cands = street_cands.get((cc, k), [])
                picked = pick_best_entity_for_street(queries, k, cands, linked_entities, cmeta, disp=disp, cc=cc)
                if picked is not None:
                    resolved_qid, ent, resolved_theme, resolved_gender = picked
                    lbs = ent.get("labels") or {}
                    resolved_label = lbs.get("en") or lbs.get("mul") or (next(iter(lbs.values()), disp))
                    is_human = bool(HUMAN_P31 & set(ent.get("p31") or []))
                    mapped_cid = qid_to_s1_cid.get(resolved_qid)
                    if mapped_cid is not None:
                        cinfo = concept_meta[mapped_cid]
                        resolved_theme = cinfo["theme"]
                        resolved_qid = cinfo["qid"]
                        resolved_label = cinfo["label"]
                        is_human = cinfo["is_person"]
                        resolved_gender = cinfo["gender"]
                        from_s1 = True
                        item_cities |= stage1_city_unions.get((cc, mapped_cid), set())

            if resolved_theme is None:
                continue

            n_cls += 1
            merge_key = resolved_qid or f"_key:{k}"
            cand_best_n = len(city_set)
            prev_e = merged_entities.get(merge_key)
            if prev_e is None:
                merged_entities[merge_key] = {
                    "qid": resolved_qid,
                    "theme": resolved_theme,
                    "label": resolved_label,
                    "is_human": is_human,
                    "gender": resolved_gender,
                    "cities": set(item_cities),
                    "disp": disp,
                    "key": k,
                    "best_n": cand_best_n,
                    "from_s1": from_s1,
                }
            else:
                prev_e["cities"].update(item_cities)
                if from_s1 and not prev_e["from_s1"]:
                    prev_e["qid"] = resolved_qid
                    prev_e["theme"] = resolved_theme
                    prev_e["label"] = resolved_label
                    prev_e["is_human"] = is_human
                    prev_e["gender"] = resolved_gender
                    prev_e["disp"] = disp
                    prev_e["key"] = k
                    prev_e["best_n"] = cand_best_n
                    prev_e["from_s1"] = True
                elif (from_s1 == prev_e["from_s1"]) and cand_best_n > prev_e["best_n"]:
                    prev_e["disp"] = disp
                    prev_e["key"] = k
                    prev_e["best_n"] = cand_best_n

        for e in sorted(merged_entities.values(), key=lambda x: (-len(x["cities"]), x["key"])):
            n_merged = len(e["cities"])
            r_theme = e["theme"]
            r_qid = e["qid"]
            r_label = e["label"]
            theme_weights[r_theme] += n_merged
            theme_counts[r_theme] += 1
            if len(top_by_theme[r_theme]) < 5:
                top_by_theme[r_theme].append([e["disp"], e["key"], n_merged, r_label, r_qid])

            if e["is_human"] and r_qid:
                seen_humans_qid[r_qid] = {
                    "name": e["disp"],
                    "key": e["key"],
                    "label": r_label or e["disp"],
                    "qid": r_qid,
                    "gender": e["gender"],
                    "theme": r_theme,
                    "n": n_merged,
                }

                if not is_bench:
                    p_entry = people_agg.setdefault(
                        r_qid,
                        {
                            "qid": r_qid,
                            "label": r_label or e["disp"],
                            "theme": r_theme,
                            "gender": e["gender"],
                            "by_country": {},
                        },
                    )
                    prev_pc = p_entry["by_country"].get(cc)
                    if prev_pc is None:
                        p_entry["by_country"][cc] = {
                            "cities": set(e["cities"]),
                            "disp": e["disp"],
                            "key": e["key"],
                            "best_n": n_merged,
                        }
                    else:
                        prev_pc["cities"].update(e["cities"])
                        if n_merged > prev_pc["best_n"]:
                            prev_pc["disp"] = e["disp"]
                            prev_pc["key"] = e["key"]
                            prev_pc["best_n"] = n_merged

        # Also check Stage 1 people matching BEYOND top_n in each country so global_people has full reach!
        if not is_bench:
            for u in universal_concepts:
                if u.get("gender") is None and not concept_meta[u["id"]]["is_person"]:
                    continue
                by_cc_entry = u["by_country"].get(cc)
                if not by_cc_entry:
                    continue
                pqid = u["qid"]
                s1_cset = stage1_city_unions.get((cc, u["id"]), set())
                p_entry = people_agg.setdefault(
                    pqid,
                    {
                        "qid": pqid,
                        "label": u["label"],
                        "theme": u["theme"],
                        "gender": u["gender"],
                        "by_country": {},
                    },
                )
                prev_pc = p_entry["by_country"].get(cc)
                if prev_pc is None:
                    p_entry["by_country"][cc] = {
                        "cities": set(s1_cset),
                        "disp": by_cc_entry[0],
                        "key": by_cc_entry[1],
                        "best_n": by_cc_entry[2],
                    }
                else:
                    prev_pc["cities"].update(s1_cset)
                    if by_cc_entry[2] > prev_pc["best_n"]:
                        prev_pc["disp"] = by_cc_entry[0]
                        prev_pc["key"] = by_cc_entry[1]
                        prev_pc["best_n"] = by_cc_entry[2]

        if not is_bench:
            total_eval += len(items)
            total_cls += n_cls

        w_sum = sum(theme_weights.values())
        if w_sum > 0:
            raw_pcts = {tid: (theme_weights[tid] / w_sum * 100.0) for tid in theme_ids}
            shares = {tid: round(v, 1) for tid, v in raw_pcts.items()}
            # Adjust largest share so displayed rounded percentages sum cleanly to 100.0
            diff = round(100.0 - sum(shares.values()), 1)
            dom_tid = max(theme_ids, key=lambda t: (raw_pcts[t], -theme_ids.index(t)))
            shares[dom_tid] = round(shares[dom_tid] + diff, 1)
        else:
            shares = {tid: 0.0 for tid in theme_ids}
            dom_tid = "civic"

        country_profiles.append({
            "code": cc,
            "name": cname,
            "top_n_evaluated": len(items),
            "classified_count": n_cls,
            "classified_pct": round(n_cls / max(1, len(items)) * 100.0, 1),
            "dominant_theme": dom_tid,
            "theme_shares": shares,
            "theme_counts": theme_counts,
            "top_by_theme": {tid: rows for tid, rows in top_by_theme.items() if rows},
        })

        humans = [h for h in seen_humans_qid.values() if h["gender"] in ("female", "male")]
        women = sorted([h for h in humans if h["gender"] == "female"], key=lambda x: -x["n"])
        men = sorted([h for h in humans if h["gender"] == "male"], key=lambda x: -x["n"])
        n_h = len(humans)
        n_f = len(women)
        n_m = len(men)
        w_f = sum(h["n"] for h in women)
        w_tot = sum(h["n"] for h in humans)
        gender_balance.append({
            "code": cc,
            "name": cname,
            "n_humans": n_h,
            "n_female": n_f,
            "n_male": n_m,
            "female_pct": round(n_f / n_h * 100.0, 1) if n_h > 0 else None,
            "weighted_female_pct": round(w_f / w_tot * 100.0, 1) if w_tot > 0 else None,
            "top_women": [{"name": h["name"], "label": h["label"], "qid": h["qid"], "n": h["n"]} for h in women[:4]],
            "top_men": [{"name": h["name"], "label": h["label"], "qid": h["qid"], "n": h["n"]} for h in men[:4]],
        })

    # Global people leaderboard
    global_people: list[dict[str, Any]] = []
    for pqid, info in people_agg.items():
        if len(info["by_country"]) < 2:
            continue
        sorted_c = sorted(info["by_country"].items(), key=lambda kv: (-len(kv[1]["cities"]), kv[0]))
        global_people.append({
            "qid": pqid,
            "label": info["label"],
            "theme": info["theme"],
            "gender": info["gender"],
            "n_countries": len(sorted_c),
            "total_cities": sum(len(v["cities"]) for _, v in sorted_c),
            "top_countries": [[cc, v["disp"], v["key"], len(v["cities"])] for cc, v in sorted_c[:10]],
        })
    global_people.sort(key=lambda x: (-x["n_countries"], -x["total_cities"], x["label"]))
    global_people = global_people[:60]

    total_humans_distinct = len(people_agg)
    out = {
        "updated_at": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "themes_meta": themes_meta,
        "coverage_stats": {
            "total_concepts_defined": len(concepts),
            "concepts_matched_2plus": len(universal_concepts),
            "top_streets_evaluated": total_eval,
            "top_streets_classified": total_cls,
            "classified_pct": round(total_cls / max(1, total_eval) * 100.0, 1),
            "distinct_people_linked": total_humans_distinct,
        },
        "universal_concepts": universal_concepts,
        "country_profiles": country_profiles,
        "gender_balance": gender_balance,
        "global_people": global_people,
    }

    OUTPUT_PATH.write_text(
        json.dumps(out, ensure_ascii=False, separators=(",", ":"), allow_nan=False),
        encoding="utf-8",
    )
    size_kb = OUTPUT_PATH.stat().st_size / 1024.0
    print(
        f"\nWROTE {OUTPUT_PATH} ({size_kb:.1f} KB) in {time.time() - t0:.1f}s — "
        f"{len(universal_concepts)} universal concepts, {total_cls}/{total_eval} "
        f"({out['coverage_stats']['classified_pct']}%) top streets classified!",
        flush=True,
    )


if __name__ == "__main__":
    main()
