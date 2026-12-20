#!/usr/bin/env python3
"""Multilingual street-name normalization for World Street Rarity."""
from __future__ import annotations

import difflib
import json
import re
import unicodedata
from collections import Counter, defaultdict
from collections.abc import Iterable
from pathlib import Path
from typing import Any

CONFIG_DIR = Path(__file__).resolve().parent.parent / "config"
LANG_CONFIG_PATH = CONFIG_DIR / "languages.json"

# Hebrew niqqud / cantillation marks (excluding U+05BE maqaf ־)
_HE_NIQQUD_RE = re.compile(r"[\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7]")
# Arabic diacritics (tashkeel)
_AR_DIACRITICS_RE = re.compile(r"[\u064B-\u065F\u0670]")
# Unicode bidirectional formatting controls (e.g. LRM/RLM/LRE/RLE/PDF/FSI/LRI/RLI/PDI/ALM)
_BIDI_CTRL_RE = re.compile(r"[\u200e\u200f\u202a-\u202e\u2066-\u2069\u061c]")

# Highway / route reference codes (e.g. "A1", "SS16", "SP42", "D940", "E45", "AP-7", "DW102", "B12", "NY 17", "US 9", "I-95")
_HIGHWAY_CODE_RE = re.compile(
    r"^(?:"
    r"(?:a|b|c|d|e|f|i|k|l|m|n|r|s|t|ss|sp|sr|sc|ap|au|cm|cv|gi|gr|ma|na|dk|dw|dp|rn|rd|cd|ch|cr|vc|v|us|ny|nj|ct|pa|vt|rt|rte)\s*[-/]?\s*\d+[a-z]?(?:\s+(?:bis|ter|dir|var|nord|sud|est|ovest|north|south|east|west|alt|bus|byp|spur))?"
    r"|(?:autostrada|autoroute|autobahn|autovia|autopista|autoput|strada statale|strada provinciale|strada regionale|route departementale|route nationale|droga krajowa|droga wojewodzka|bundesstrasse|landstrasse|state route|county route|county road|us route|us highway|interstate|new york state route|state highway|כביש)\s+[a-z0-9]{1,3}[-/]?\d+[a-z]?(?:\s+(?:north|south|east|west|nord|sud|est|ovest|bis|ter))?"
    r"|(?:autostrada|autoroute|autobahn|autovia|autopista|autoput|strada statale|strada provinciale|strada regionale|route departementale|route nationale|droga krajowa|droga wojewodzka|bundesstrasse|landstrasse|state route|county route|county road|us route|us highway|interstate|new york state route|state highway|כביש)\s+(?:no\s*)?(?:#\s*)?\d+[a-z]?(?:\s+(?:north|south|east|west|nord|sud|est|ovest|bis|ter))?"
    r"|(?:ancienne\s+)?(?:route\s+)?nationale\s*(?:no\s*)?(?:#\s*)?\d+[a-z]?"
    r")$",
    re.IGNORECASE,
)

# Purely numeric / ordinal street names (excluding historical dates like "20 Settembre", "14 Juillet", "3 Maja")
_PURE_NUMERIC_RE = re.compile(
    r"^(?:\d+[a-z]?|\d+(?:st|nd|rd|th|e|er|ere|eme|re|o|a|°|º|ª|ra|ro|da|do|ta|to|ma|mo|va|vo|na|no)?|\d+\s+(?:j|ja|e))$",
    re.IGNORECASE,
)

# Brazilian federal & state highway codes (e.g. "BR-101", "MG-050", "SP-270", "DF-001", "Rodovia BR-116")
_BR_HIGHWAY_RE = re.compile(
    r"^(?:(?:rodovia|rod|estrada)\s+)?"
    r"(?:br|df|ac|al|am|ap|ba|ce|es|go|ma|mg|ms|mt|pa|pb|pe|pi|pr|rj|rn|ro|rr|rs|sc|se|sp|to)"
    r"\s*\d{2,3}[a-z]?(?:\s+(?:norte|sul|leste|oeste|km\s*\d+))?$",
    re.IGNORECASE,
)
# Brazilian placeholder/unnamed streets (e.g. "Rua Sem Nome", "Rua Projetada 2", "Rua Projetada Seis", "S/N")
_BR_NOISE_RE = re.compile(
    r"^(?:sem nome|sem denominacao|s n|nao identificada|a denominar|"
    r"projetada(?:\s+(?:[a-z]|\d+[a-z]?|um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez))?)$",
    re.IGNORECASE,
)
# Standalone numbered/ordinal Brazilian streets (e.g. "1ª Avenida", "Primeira Avenida", "Segunda Rua")
_BR_ORDINAL_STREET_RE = re.compile(
    r"^(?:\d+[ao]|primeir[ao]|segund[ao]|terceir[ao]|quart[ao]|quint[ao]|sext[ao]|setim[ao]|oitav[ao]|non[ao]|decim[ao])"
    r"\s+(?:rua|avenida|travessa|alameda|via|viela|beco|passagem|quadra|linha)$",
    re.IGNORECASE,
)
# Leading ordinal sub-alley prefix when followed by road type + street name (e.g. "1ª Travessa Vitória")
_BR_ORDINAL_PREFIX_RE = re.compile(
    r"^(?:\d+[ao]|primeir[ao]|segund[ao]|terceir[ao]|quart[ao]|quint[ao]|sext[ao]|setim[ao]|oitav[ao]|non[ao]|decim[ao])"
    r"\s+(?=(?:rua|avenida|travessa|alameda|ladeira|viela|beco|passagem|praca|estrada|caminho|via|ruela)\s+\S)",
    re.IGNORECASE,
)
# Brasília (DF) & planned-city alphanumeric sector/block grid codes (e.g. "SQSW 105", "SQSW 104/103", "SHIS QI 15", "QNM 18")
_BR_GRID_CODE_RE = re.compile(
    r"^(?:sq[ns]w?|cl[ns]w?|eq(?:n|s|sw|nw|rsw)|qrsw|ccsw|qmsw|q[nsr][a-z]?|c[ns][a-z]|sh[ic][ns]w?(?:\s+q[il])?|aos|sw)"
    r"\s+\d+(?:\s+\d+)?(?:\s+[a-z])?$",
    re.IGNORECASE,
)

# Latin American Spanish highway/route codes (e.g. "RN 9", "RP 11", "Ruta Nacional 40", "Ruta 5 Sur", "PE-1N", "PY02", "CH-57", "PR-102", "CA-1")
_ES_LATAM_HIGHWAY_RE = re.compile(
    r"^(?:"
    r"(?:ruta\s+(?:nacional|provincial|estatal|departamental|regional|interprovincial|py)|rn|rp|pe|py|ch|pr|ca)\s*[-/]?\s*\d+[a-z]?(?:\s+(?:norte|sur|este|oeste|oriente|poniente|n|s|e|o|km\s*\d+))?"
    r"|ruta\s+\d+[a-z]?(?:\s+(?:norte|sur|este|oeste|km\s*\d+))?"
    r"|(?:au|autopista)\s+\d+[a-z]?"
    r"|(?:troncal|local|ramal)\s+\d+[a-z]?"
    r"|carretera\s+(?:federal|estatal|libre|cuota|mex|panamericana|interamericana|pr|ca)\s*[-/]?\s*\d+[a-z]?"
    r"|(?:kilometro|km)\s+\d+(?:\s+\d+)?"
    r")$",
    re.IGNORECASE,
)
# Latin American Spanish placeholder/unnamed streets (e.g. "Calle Sin Nombre", "S/N", "Calle Proyectada 2")
_ES_LATAM_NOISE_RE = re.compile(
    r"^(?:sin nombre|sin denominacion|s n|por designar|a designar|no identificada|"
    r"proyectad[ao](?:\s+(?:[a-z]|\d+[a-z]?|uno|una|dos|tres|cuatro|cinco|seis|sete|siete|ocho|nueve|diez))?)$",
    re.IGNORECASE,
)
# Standalone numbered/ordinal Spanish streets (e.g. "1ra Avenida", "Segunda Calle", "2.° Vereda", "Calle 10 Sur", "3a Calle A", "2a Calle Zona 1")
_ES_LATAM_ORDINAL_STREET_RE = re.compile(
    r"^(?:\d+(?:\s*[°ºªo])?(?:ra|da|ta|ma|va|na|er|ro|to|mo|no|vo|o|a)?|primer[ao]|segund[ao]|tercer[ao]|cuart[ao]|quint[ao]|sext[ao]|septim[ao]|octav[ao]|noven[ao]|decim[ao])"
    r"\s+(?:calle|avenida|carrera|pasaje|jiron|diagonal|transversal|via|senda|manzana|cuadra|vereda|callejon|proyectad[ao]|metros)(?:\s+[a-z])?(?:\s+zona\s+\d+)?$",
    re.IGNORECASE,
)
_ES_LATAM_ORDINAL_PREFIX_RE = re.compile(
    r"^(?:\d+(?:\s*[°ºª]|\s+[oa](?=\s+(?:calle|avenida|carrera|pasaje|jiron|diagonal|transversal|callejon|vereda)))|\d+(?:ra|da|ta|ma|va|na|er|ro|to|mo|no|vo))\s+"
    r"(?=(?:calle|avenida|carrera|pasaje|jiron|diagonal|transversal|callejon|vereda)\s+\S)",
    re.IGNORECASE,
)
_ES_LATAM_GRID_NUM_RE = re.compile(
    r"^(?:"
    r"\d+(?:ra|ro|da|do|ta|to|ma|mo|va|vo|na|no|[a-z])?(?:\s+(?:bis|[a-z]{1,2}|norte|sur|este|oeste|occidente|oriente|poniente|n|s|e|o|no|ne|so|se|proyectad[ao]|metros|\d+)){1,4}"
    r"|[a-z]\s+\d+[a-z]?"
    r"|\d+\s+[a-z]\s+\d+"
    r")$",
    re.IGNORECASE,
)
_ES_LATAM_TRAILING_QUAD_RE = re.compile(r"\s+(?:no|ne|so|se|n\s*o|n\s*e|s\s*o|s\s*e)$", re.IGNORECASE)

# Leading 3-5 digit house-number / block ranges baked into Overture primary names (e.g. Western Canada "100 Canova Place SW")
_EN_ADDR_PREFIX_RE = re.compile(
    r"^(?:\d{3,5}(?:\s+\d{3,5})?)\s+(?:"
    r"(?!(?:feet|ft|foot|adi|mile|miles|acre|acres|island|islands|yard|yards|oaks?|toll|km|meter|meters|metre|metres|"
    r"sideroad|side|concession|line|blk|block|year|years|anniversary|st|nd|rd|th|"
    r"street|avenue|ave|av|road|rd|boulevard|blvd|highway|hwy|route|rte|drive|dr|lane|ln|court|ct|place|pl|way|circle|cir|crescent|cres|close|cl|trail|trl|terrace|ter|parkway|pkwy|square|sq|alley|loop|mews|cove|cv|private|pvt|"
    r"north|south|east|west|northeast|northwest|southeast|southwest|n|s|e|w|ne|nw|se|sw|nord|sud|est|ouest)\b)"
    r"(?=[a-z][a-z']+\s+[a-z]{2,})"
    r"|(?=(?:north|south|east|west|northeast|northwest|southeast|southwest)\s+"
    r"(?!(?:street|st|avenue|ave|av|road|rd|boulevard|blvd|drive|dr|lane|ln|court|ct|place|pl|way|circle|cir|crescent|cres|close|cl|trail|trl|terrace|ter|parkway|pkwy|square|sq|alley|loop|mews|cove|cv|extension|ext|frontage|bypass)\b)"
    r"[a-z][a-z']+\s+[a-z]{2,})"
    r"|(?=st\s+(?!(?:north|south|east|west|northeast|northwest|southeast|southwest|n|s|e|w|ne|nw|se|sw|frontage|diversion|extension)\b)[a-z]{3,}\s+[a-z]{2,})"
    r")",
    re.IGNORECASE,
)

# French/Quebec ordinal numbered streets (e.g. "16e Rue", "9e Rue Sud", "1re Avenue") & Western Canadian Dominion grid roads
_FR_ORDINAL_STREET_RE = re.compile(
    r"^\d+(?:e|er|ere|re|eme)\s+(?:rue|avenue|av|rang|boulevard)(?:\s+(?:nord|sud|est|ouest|n|s|e|o))?$",
    re.IGNORECASE,
)
_CA_GRID_RE = re.compile(
    r"^(?:(?:range|township)\s+(?:road|rd)|concession(?:\s+road)?)\s+\d+[a-z]?$",
    re.IGNORECASE,
)

# US state/county/FM highway route codes (e.g. "FM 1960", "SH 121", "TX 71", "CA 1", "State Road 7")
_US_HIGHWAY_RE = re.compile(
    r"^(?:"
    r"(?:fm|rm|sh|tx|ca|fl|il|oh|mi|wa|az|nv|ut|id|mt|wy|ok|ia|ks|ne|nm|ky|tn|ga|nc|va|md|wv|wi|mn|mo|ak|hi)\s*[-/]?\s*\d+[a-z]?(?:\s+(?:north|south|east|west|n|s|e|o|bus|alt|byp|spur|loop))?"
    r"|(?:state road|farm to market(?: road)?|ranch(?: to market)? road)\s+\d+[a-z]?"
    r")$",
    re.IGNORECASE,
)

# Turkish highway codes, placeholder names, and numbered sub-streets
_TR_HIGHWAY_RE = re.compile(
    r"^(?:(?:o|d|e)\s*\d+[a-z]?|(?:otoyol|devlet yolu)\s+\d+|tem)$",
    re.IGNORECASE,
)
_TR_NOISE_RE = re.compile(r"^(?:isimsiz|adsiz|isim yok)$", re.IGNORECASE)
_TR_NUMERIC_RE = re.compile(
    r"^(?:\d+(?:\s+\d+){1,2}(?:\s+[a-z])?|\d+\s+(?:no\s*'?\s*lu|nolu|no|inci|nci|uncu|[a-z])|[a-z]\s+\d+[a-z]?)$",
    re.IGNORECASE,
)
# Francophone African numbered grid codes (e.g. "Rue HLM-13", "Rue BIS-02", "2x2", "Rue 5.940", "Rue 9.22", "Rue DF-08")
_FR_AFRICA_GRID_RE = re.compile(
    r"^(?:(?:hlm|bis|sicap|df|mz|gmb|gy|gd|nds|lec|fa|bg|lib|pa|dx|dg|fn|okm|cr|rs|ks)\s+\d{1,3}[a-z]?|\d+\s*x\s*\d+|\d{1,2}\s+\d{2,3}[a-z]?)$",
    re.IGNORECASE,
)
# Addis Ababa sub-city grid street codes (e.g. "BL_03_534 Street", "Gulele_08_1745 St")
_ET_GRID_RE = re.compile(r"^[a-z]{2,12}\s+\d{2}\s+\d{2,4}$", re.IGNORECASE)
# Lusophone African (Mozambique) numbered sector-grid codes (e.g. "Rua 5.045")
_PT_AFRICA_GRID_RE = re.compile(r"^\d{1,2}\s+\d{3}[a-z]?$", re.IGNORECASE)

# Indian highway codes, placeholder names, numbered cross/main grids, and sub-lane suffixes
_IN_HIGHWAY_RE = re.compile(
    r"^(?:(?:old\s+)?(?:nh|sh|mdr|odr|ah|ne)\s*[-/]?\s*\d+[a-z]?|"
    r"(?:national\s+highway|state\s+highway|major\s+district\s+road|national\s+expressway)\s*(?:no\s*)?\d+[a-z]?)$",
    re.IGNORECASE,
)
_IN_NOISE_RE = re.compile(
    r"^(?:unnamed|unknown|no name|not named|unamed|untitled|"
    r"road|street|avenue|lane|marg|flyover|flyover ramp|underpass|"
    r"residential|internal|approach|sub|junction|junciton)$",
    re.IGNORECASE,
)
_IN_NUMERIC_RE = re.compile(
    r"^(?:"
    r"\d+(?:st|nd|rd|th)?(?:\s+[a-z])?\s+(?:main|cross|stage|phase|block|sector|street|st|road|rd|avenue|ave|lane|ln|gali|galli|gully|bylane)(?:\s+(?:road|rd|street|st|lane|ln|cross|main))?(?:\s+[a-z0-9]{1,3})?"
    r"|(?:gali|galli|gully|road|rd|street|st|lane|ln|main|cross|sector|sec|block|phase|stage|bylane|by\s*lane|bye\s*lane)\s+(?:no\s+|number\s+)?\d+[a-z]?(?:\s+[a-z])?"
    r"|(?:no|number)\s+\d+[a-z]?"
    r"|\d+(?:st|nd|rd|th)?\s+[a-z]"
    r"|v\d+"
    r")$",
    re.IGNORECASE,
)
_IN_SUBLANE_RE = re.compile(
    r"\s+(?:gali|galli|gully|lane|ln|street|st|road|rd|phase|sector|sec|block|stage|bylane)\s+(?:no\s+|number\s+)?\d+[a-z]?$",
    re.IGNORECASE,
)
_IN_ORDINAL_SUB_RE = re.compile(r"\s+\d+(?:st|nd|rd|th)(?:\s+[a-z])?$", re.IGNORECASE)

# Devanagari digit normalization
_INDIC_DIGIT_TRANSLIT = str.maketrans({
    "०": "0", "१": "1", "२": "2", "३": "3", "४": "4",
    "५": "5", "६": "6", "७": "7", "८": "8", "९": "9",
})

# Southeast Asian native digits (Thai, Lao, Myanmar, Khmer)
_SEA_DIGIT_TRANSLIT = str.maketrans({
    "๐": "0", "๑": "1", "๒": "2", "๓": "3", "๔": "4",
    "๕": "5", "๖": "6", "๗": "7", "๘": "8", "๙": "9",
    "໐": "0", "໑": "1", "໒": "2", "໓": "3", "໔": "4",
    "໕": "5", "໖": "6", "໗": "7", "໘": "8", "໙": "9",
    "၀": "0", "၁": "1", "၂": "2", "၃": "3", "၄": "4",
    "၅": "5", "၆": "6", "၇": "7", "၈": "8", "၉": "9",
    "០": "0", "១": "1", "២": "2", "៣": "3", "៤": "4",
    "៥": "5", "៦": "6", "៧": "7", "៨": "8", "៩": "9",
})

# Indonesian / Malaysian / Bruneian placeholder & numbered urban grids
_ID_MS_NOISE_RE = re.compile(
    r"^(?:tanpa nama|tidak bernama|tak bernama|jalan tanpa nama|unnamed|unknown|no name|jalan|lorong|gang)$",
    re.IGNORECASE,
)
_ID_MS_GRID_RE = re.compile(
    r"^(?:"
    r"(?:gang|gg|lorong|lr|jalan|jl|jln|blok|block|rt|rw|simpang|spg|no|nomor)\s+\d+[a-z]?(?:\s+\d+[a-z]?)?"
    r"|(?:ss|pju|usj|pjs|pj|bp|sd)\s*\d+(?:\s+\d+[a-z]?)+"
    r"|(?:ss|pju|usj|pjs|bp)\s*\d+[a-z]?"
    r"|blok\s+[a-z]\s*\d+[a-z]?"
    r"|\d+\s+\d+[a-z]?"
    r"|\d+[a-z]?\s+\d+[a-z]?(?:\s+[a-z])?"
    r")$",
    re.IGNORECASE,
)

# Vietnamese highway codes, numbered streets & preserved historical dates
_VI_HIST_DATE_RE = re.compile(
    r"^(?:30\s+4|2\s+9|19\s+5|3\s+2|26\s+3|23\s+10|8\s+3|20\s+11|22\s+12|27\s+7|1\s+5|1\s+6|10\s+10|7\s+5|19\s+8|27\s+2|23\s+9|30\s+thang\s+4|2\s+thang\s+9)$",
    re.IGNORECASE,
)
_VI_HIGHWAY_RE = re.compile(
    r"^(?:(?:ql|dt|tl|ct|ah|hl|dh|quoc lo|tinh lo|duong tinh|cao toc)\s*\d+[a-z]?(?:\s+\d+[a-z]?)?)$",
    re.IGNORECASE,
)
_VI_NOISE_RE = re.compile(
    r"^(?:duong khong ten|khong ten|unnamed|unknown|no name|duong|hem|ngo|ngach)$",
    re.IGNORECASE,
)
_VI_NUMERIC_RE = re.compile(
    r"^(?:"
    r"(?:duong\s+|hem\s+|ngo\s+|ngach\s+)?so\s*\d+[a-z]?(?:\s+\d+[a-z]?)?"
    r"|(?:d|n|k|h|l|a|b|c)\s*\d+[a-z]?"
    r"|\d+\s+\d+(?:\s+\d+)?"
    r")$",
    re.IGNORECASE,
)

# Thai highway codes & numbered sois
_TH_HIGHWAY_RE = re.compile(
    r"^(?:(?:ทางหลวงแผ่นดินหมายเลข|ทางหลวงชนบท|ทางหลวงหมายเลข|ทางหลวง|ทล)\s*\d+[a-z]?|(?:route|hwy)\s*\d+[a-z]?)$",
    re.IGNORECASE,
)
_TH_NOISE_RE = re.compile(
    r"^(?:ไม่มีชื่อ|ไม่ระบุชื่อ|ถนนไม่มีชื่อ|ถนน|ซอย|ตรอก|unnamed|unknown|no name)$",
    re.IGNORECASE,
)
_TH_NUMERIC_RE = re.compile(
    r"^(?:"
    r"(?:ซอย|แยก|หมู่ที่|หมู่|ตรอก|เทศบาล|soi|yaek|moo)\s*\d+[a-z]?(?:\s+\d+[a-z]?)*"
    r"|\d+\s+(?:แยก|ซอย)\s*\d+[a-z]?"
    r"|\d+\s+\d+(?:\s+\d+)?"
    r")$",
    re.IGNORECASE,
)

# Khmer (Phnom Penh) numbered streets & national roads
_KM_HIGHWAY_RE = re.compile(
    r"^(?:(?:ផ្លូវជាតិលេខ|ផ្លូវជាតិ|ផ្លូវខេត្តលេខ|ផ្លូវលេខ|nr|nh)\s*\d+[a-z]?)$",
    re.IGNORECASE,
)
_KM_NUMERIC_RE = re.compile(
    r"^(?:"
    r"(?:ផ្លូវលេខ|ផ្លូវ|street|st|road|rd|lane)\s*\d+[a-z]?(?:\s+\d+[a-z]?)?"
    r"|\d+[a-z]?\s*(?:st|street|rd|road)"
    r")$",
    re.IGNORECASE,
)

# Philippine / Tagalog numbered subdivision grids
_TL_NUMERIC_RE = re.compile(
    r"^(?:"
    r"(?:phase|block|blk|lot|purok|sitio|zone|road|rd|street|st|avenue|ave|lane|ext|extension)\s*(?:no\s*)?\d+[a-z]?(?:\s+[a-z])?"
    r"|\d+(?:st|nd|rd|th)\s+(?:street|st|avenue|ave|road|rd|lane|ext|extension)"
    r")$",
    re.IGNORECASE,
)

# Australia / New Zealand state highway codes (e.g. "SH 1", "State Highway 1")
_AU_NZ_HIGHWAY_RE = re.compile(
    r"^(?:sh\s*[-/]?\s*\d+[a-z]?|state\s+highway\s+\d+[a-z]?|metroad\s+\d+|m\s*\d+)$",
    re.IGNORECASE,
)
_FR_TERRITORIAL_HWY_RE = re.compile(
    r"^(?:territoriale|provinciale(?:\s+(?:nord|sud))?|rt|rp)\s*\d+[a-z]?$",
    re.IGNORECASE,
)

# Central Asia & Caucasus highway codes and Soviet/post-Soviet numbered microdistricts/lanes
_CA_EU_HIGHWAY_RE = re.compile(
    r"^(?:(?:m|a|p|r|s|e|sh|k|h)\s*[-/]?\s*\d{1,3}[a-z]?|(?:трасса|автодорога|автомагистраль)\s+[a-zа-яё]?\s*\d+[a-z]?)$",
    re.IGNORECASE,
)
_CA_EU_NUMERIC_RE = re.compile(
    r"^(?:"
    r"(?:\d+\s+(?:микрорайон|мкр|квартал|линия|тупик|проезд|переулок|улица|участок|құрылыс|көше|көшесі|бурылыс|шағын аудан|даңғылы|միկրոշրջան|փողոց|նրբանցք|քუჩა|ჩიხი|შესახვევი))"
    r"|(?:(?:микрорайон|мкр|квартал|линия|тупик|проезд|переулок|көше|көшесі|mikrorayon|mkr|mavze|daha|massiv|kochasi|ko'chasi|tor ko'cha|berk ko'cha|kucəsi|kucesi|donge|məhəllə|mehelle|ქუჩა|ჩიხი|შესახვევი|նրբանցք|թաղամաս)\s+\d+[a-z]?)"
    r"|\d+\s*(?:i|yi|y|in|ci|cu|üncü|nci|inchi|нчи|ыншы|інші|րդ|ე)\s*(?:линия|проезд|переулок|тупик|улица|көше|көшесі|kucəsi|kucesi|ko'chasi|kochasi|քუჩა|ჩიხი|փողոց|նրբանցք)"
    r")$",
    re.IGNORECASE,
)

# Middle East Arabic, Kurdish, and Persian placeholder/grid/sub-alley normalization (post-fold_for_key)
_ME_AR_NOISE_RE = re.compile(
    r"^(?:بدون اسم|غير مسمي|غير مسما|بوليفارد|شارع|طريق|سكه|ممر|unnamed|unknown|no name)$",
    re.IGNORECASE,
)
_ME_AR_GRID_RE = re.compile(
    r"^(?:"
    r"\d{1,4}\s+\d{1,4}[a-z\u0621-\u064a]?"
    r"|\d{1,4}\s*[a-z\u0621-\u064a]"
    r"|\d{1,4}\s+(?:جاده|فرعي|ممر|سكه|سيكا|lane|avenue|ave|street|st)\s+\d+[a-z\u0621-\u064a]?"
    r"|(?:فرعي|ممر|سكه|سيكا|واي|شارع|طريق|زقاق|جاده|رقم|دوار|block|zone|sector|way|sikka|lane|junction|roundabout)\s+\d+[a-z\u0621-\u064a]?"
    r")$",
    re.IGNORECASE,
)
_ME_AR_SUB_ALLEY_RE = re.compile(
    r"(?:\s+(?:ممر|فرعي|تفرع|زقاق)\s+\d+[a-z\u0621-\u064a]?|\s+\d{2,4}\s+\d{1,4})$",
    re.IGNORECASE,
)
_FA_NOISE_RE = re.compile(
    r"^(?:بدون نام|بي نام|نامشخص|فرعي|اصلي|كوچه|خيابان|بلوار|ميدان|بن بست|سرك|سڑك|unnamed|unknown)$",
    re.IGNORECASE,
)
_FA_ORDINAL_WORDS_RE = re.compile(
    r"^(?:"
    r"اول|يكم|دوم|سوم|چهارم|پنجم|ششم|هفتم|هشتم|نهم|دهم|"
    r"يازدهم|دوازدهم|سيزدهم|چهاردهم|پانزدهم|شانزدهم|هفدهم|هجدهم|نوزدهم|بيستم"
    r"|\d+\s+(?:شرقي|غربي|شمالي|جنوبي)"
    r"|(?:فرعي|كوچه|خيابان|بلوك|فاز|سرك|سڑك)\s+\d+"
    r"|(?:\d+|دو|سه|چهار|پنج|شش|هفت|هشت|نه|ده|دوازده|پانزده|بيست|سي|چهل)\s*متري(?:\s+(?:\d+|اول|يكم|دوم|سوم|چهارم|پنجم|ششم|هفتم|هشتم|نهم|دهم|يازدهم|دوازدهم|سيزدهم|چهاردهم|پانزدهم|شانزدهم|هفدهم|هجدهم|نوزدهم|بيستم|شرقي|غربي|شمالي|جنوبي))*"
    r")$",
    re.IGNORECASE,
)
_FA_METRI_PREF_RE = re.compile(
    r"^(?:\d+|دو|سه|چهار|پنج|شش|هفت|هشت|نه|ده|دوازده|پانزده|بيست|سي|چهل)\s*متري\s+",
    re.IGNORECASE,
)
_FA_SUB_ALLEY_RE = re.compile(
    r"\s+(?:\d+[a-z]?|يكم|اول|دوم|سوم|چهارم|پنجم|ششم|هفتم|هشتم|نهم|دهم|يازدهم|دوازدهم)$",
    re.IGNORECASE,
)

# Arabic orthographic, Persian Kaf/Yeh/Heh, and Eastern Arabic / Persian digit normalization
_AR_NORM_TRANSLIT = str.maketrans({
    "أ": "ا",
    "إ": "ا",
    "آ": "ا",
    "ٱ": "ا",
    "ى": "ي",
    "ی": "ي",
    "ک": "ك",
    "ة": "ه",
    "ۀ": "ه",
    "ؤ": "و",
    "ئ": "ي",
    "\u0640": "",
    "٠": "0",
    "١": "1",
    "٢": "2",
    "٣": "3",
    "٤": "4",
    "٥": "5",
    "٦": "6",
    "٧": "7",
    "٨": "8",
    "٩": "9",
    "۰": "0",
    "۱": "1",
    "۲": "2",
    "۳": "3",
    "۴": "4",
    "۵": "5",
    "۶": "6",
    "۷": "7",
    "۸": "8",
    "۹": "9",
})

# Special Latin & South Slavic Cyrillic transliterations before NFKD stripping
_LATIN_TRANSLIT = str.maketrans({
    "ı": "i",
    "İ": "i",
    "ß": "ss",
    "ẞ": "ss",
    "ł": "l",
    "Ł": "l",
    "ø": "o",
    "Ø": "o",
    "æ": "ae",
    "Æ": "ae",
    "œ": "oe",
    "Œ": "oe",
    "đ": "dj",
    "Đ": "dj",
    "ð": "d",
    "Ð": "d",
    "þ": "th",
    "Þ": "th",
    # Serbian / Macedonian / Ukrainian / Belarusian / Bulgarian / Russian Cyrillic -> Latin
    "а": "a", "А": "a",
    "б": "b", "Б": "b",
    "в": "v", "В": "v",
    "г": "g", "Г": "g",
    "ґ": "g", "Ґ": "g",
    "д": "d", "Д": "d",
    "ђ": "dj", "Ђ": "dj",
    "ѓ": "g", "Ѓ": "g",
    "е": "e", "Е": "e",
    "ё": "e", "Ё": "e",
    "є": "je", "Є": "je",
    "ж": "z", "Ж": "z",
    "з": "z", "З": "z",
    "ѕ": "dz", "Ѕ": "dz",
    "и": "i", "И": "i",
    "і": "i", "І": "i",
    "ї": "ji", "Ї": "ji",
    "й": "j", "Й": "j",
    "ј": "j", "Ј": "j",
    "к": "k", "К": "k",
    "л": "l", "Л": "l",
    "љ": "lj", "Љ": "lj",
    "м": "m", "М": "m",
    "н": "n", "Н": "n",
    "њ": "nj", "Њ": "nj",
    "о": "o", "О": "o",
    "п": "p", "П": "p",
    "р": "r", "Р": "r",
    "с": "s", "С": "s",
    "т": "t", "Т": "t",
    "ћ": "c", "Ћ": "c",
    "ќ": "k", "Ќ": "k",
    "у": "u", "У": "u",
    "ў": "u", "Ў": "u",
    "ф": "f", "Ф": "f",
    "х": "h", "Х": "h",
    "ц": "c", "Ц": "c",
    "ч": "c", "Ч": "c",
    "џ": "dz", "Џ": "dz",
    "ш": "s", "Ш": "s",
    "щ": "st", "Щ": "st",
    "ъ": "a", "Ъ": "a",
    "ы": "y", "Ы": "y",
    "ь": "", "Ь": "",
    "э": "e", "Э": "e",
    "ю": "ju", "Ю": "ju",
    "я": "ja", "Я": "ja",
    # Greek -> Latin (accents stripped by NFKD after NFC/translation)
    "α": "a", "Α": "a", "ά": "a", "Ά": "a",
    "β": "v", "Β": "v",
    "γ": "g", "Γ": "g",
    "δ": "d", "Δ": "d",
    "ε": "e", "Ε": "e", "έ": "e", "Έ": "e",
    "ζ": "z", "Ζ": "z",
    "η": "i", "Η": "i", "ή": "i", "Ή": "i",
    "θ": "th", "Θ": "th",
    "ι": "i", "Ι": "i", "ί": "i", "Ί": "i", "ϊ": "i", "ΐ": "i",
    "κ": "k", "Κ": "k",
    "λ": "l", "Λ": "l",
    "μ": "m", "Μ": "m",
    "ν": "n", "Ν": "n",
    "ξ": "x", "Ξ": "x",
    "ο": "o", "Ο": "o", "ό": "o", "Ό": "o",
    "π": "p", "Π": "p",
    "ρ": "r", "Ρ": "r",
    "σ": "s", "ς": "s", "Σ": "s",
    "τ": "t", "Τ": "t",
    "υ": "y", "Υ": "y", "ύ": "y", "Ύ": "y", "ϋ": "y", "ΰ": "y",
    "φ": "f", "Φ": "f",
    "χ": "ch", "Χ": "ch",
    "ψ": "ps", "Ψ": "ps",
    "ω": "o", "Ω": "o", "ώ": "o", "Ώ": "o",
    # Extended Cyrillic (Kazakh, Kyrgyz, Tajik, Mongolian) & Azeri -> Latin
    "ә": "a", "Ә": "a",
    "ə": "e", "Ə": "e",
    "ғ": "g", "Ғ": "g",
    "қ": "k", "Қ": "k",
    "ң": "n", "Ң": "n",
    "ө": "o", "Ө": "o",
    "ұ": "u", "Ұ": "u",
    "ү": "u", "Ү": "u",
    "һ": "h", "Һ": "h",
    "ҳ": "h", "Ҳ": "h",
    "ҷ": "j", "Ҷ": "j",
    "ӣ": "i", "Ӣ": "i",
    "ӯ": "u", "Ӯ": "u",
})

# Nouns that should not lose a leading directional (e.g. "West End", "North Side", "East River")
_PROTECTED_AFTER_DIR = {
    "end", "side", "point", "park", "shore", "view", "river", "harbor",
    "bay", "island", "field", "wood", "hill", "hills", "gate", "bridge",
    "port", "beach", "lake", "creek", "brook", "haven", "ridge", "meadow",
}

_LANG_CACHE: dict[str, dict[str, list[str]]] | None = None
_PREPARED_CACHE: dict[
    tuple[int, tuple[str, ...]],
    tuple[list[tuple[str, bool]], list[tuple[str, bool]], list[str], list[str], list[str], list[str], list[str]],
] = {}
_SLASH_SEP_RE = re.compile(r"\s+/\s+")
_DASH_SEP_RE = re.compile(r"\s+[-–—]\s+")
_BILINGUAL_SEP_RE = re.compile(r"\s+(?:/|[-–—])\s+")
_CYRILLIC_LANG_ORDER = ("ru", "sr", "mk", "bg", "uk", "kk", "ky", "tg", "mn")


def load_lang_rules(path: Path = LANG_CONFIG_PATH) -> dict[str, dict[str, list[str]]]:
    global _LANG_CACHE
    if _LANG_CACHE is not None and path == LANG_CONFIG_PATH:
        return _LANG_CACHE
    raw = json.loads(path.read_text(encoding="utf-8"))
    rules = {k: v for k, v in raw.items() if not k.startswith("_")}
    if path == LANG_CONFIG_PATH:
        _LANG_CACHE = rules
    return rules


def _prepare_lang_affixes(
    languages: list[str],
    rules: dict[str, dict[str, list[str]]],
) -> tuple[list[tuple[str, bool]], list[tuple[str, bool]], list[str], list[str], list[str], list[str], list[str], list[str]]:
    cache_key = (id(rules), tuple(languages))
    cached = _PREPARED_CACHE.get(cache_key)
    if cached is not None:
        return cached

    raw_pref, raw_conn, raw_suf, raw_dir, raw_fused, raw_fused_pref, raw_titles, raw_titles_multi = (
        [], [], [], [], [], [], [], []
    )
    for lang in languages:
        lr = rules.get(lang, {})
        raw_pref.extend(lr.get("prefixes", []))
        raw_conn.extend(lr.get("connectors", []))
        raw_suf.extend(lr.get("suffixes", []))
        raw_dir.extend(lr.get("directionals", []))
        raw_fused.extend(lr.get("fused_suffixes", []))
        raw_fused_pref.extend(lr.get("fused_prefixes", []))
        raw_titles.extend(lr.get("titles", []))
        raw_titles_multi.extend(lr.get("titles_multi", []))

    def _prep_pref(items: list[str]) -> list[tuple[str, bool]]:
        seen: set[tuple[str, bool]] = set()
        out: list[tuple[str, bool]] = []
        for item in sorted(items, key=len, reverse=True):
            f = fold_for_key(item)
            if not f:
                continue
            pair = (f, item.endswith("'"))
            if pair not in seen:
                seen.add(pair)
                out.append(pair)
        out.sort(key=lambda x: len(x[0]), reverse=True)
        return out

    def _prep_plain(items: list[str]) -> list[str]:
        seen: set[str] = set()
        out: list[str] = []
        for item in items:
            f = fold_for_key(item)
            if f and f not in seen:
                seen.add(f)
                out.append(f)
        out.sort(key=len, reverse=True)
        return out

    prepared = (
        _prep_pref(raw_pref),
        _prep_pref(raw_conn),
        _prep_plain(raw_suf),
        _prep_plain(raw_dir),
        _prep_plain(raw_fused),
        _prep_plain(raw_fused_pref),
        _prep_plain(raw_titles),
        _prep_plain(raw_titles_multi),
    )
    _PREPARED_CACHE[cache_key] = prepared
    return prepared


_PUNCT_RE = re.compile(r"[.,;:!?()\[\]{}]")
_WS_RE = re.compile(r"\s+")
_ASCII_FOLD_TABLE = str.maketrans({
    "`": "'",
    "-": " ",
    "/": " ",
    "_": " ",
    ".": " ",
    ",": " ",
    ";": " ",
    ":": " ",
    "!": " ",
    "?": " ",
    "(": " ",
    ")": " ",
    "[": " ",
    "]": " ",
    "{": " ",
    "}": " ",
})


def fold_for_key(text: str) -> str:
    """Fold case, diacritics, and punctuation for language-agnostic canonical key matching."""
    s = _BIDI_CTRL_RE.sub("", text).replace("\u200b", "").replace("\u200c", " ").strip()
    if s.isascii():
        return _WS_RE.sub(" ", s.lower().translate(_ASCII_FOLD_TABLE)).strip()
    s = unicodedata.normalize("NFC", s)
    s = _HE_NIQQUD_RE.sub("", s)
    s = _AR_DIACRITICS_RE.sub("", s)
    s = s.translate(_AR_NORM_TRANSLIT)
    s = s.translate(_INDIC_DIGIT_TRANSLIT)
    s = s.translate(_SEA_DIGIT_TRANSLIT)
    s = s.translate(_LATIN_TRANSLIT).lower()
    # Strip combining marks (accents) from Latin scripts while preserving Hebrew/Arabic/Indic/SEA marks
    nfkd = unicodedata.normalize("NFKD", s)
    s = "".join(
        ch for ch in nfkd
        if unicodedata.category(ch) != "Mn"
        or (0x0900 <= ord(ch) <= 0x0EFF)
        or (0x1000 <= ord(ch) <= 0x109F)
        or (0x1780 <= ord(ch) <= 0x17FF)
    )
    s = unicodedata.normalize("NFC", s)
    for ch in ("'", "`", "’", "‘", "´", "׳", "ʼ", "ʻ"):
        s = s.replace(ch, "'")
    for ch in ('"', "”", "“", "״"):
        s = s.replace(ch, '"')
    for dash in ("-", "–", "—", "־", "−", "/", "_"):
        s = s.replace(dash, " ")
    # Remove stray punctuation except apostrophe & double-quote (needed for Hebrew acronyms)
    s = _PUNCT_RE.sub(" ", s)
    return _WS_RE.sub(" ", s).strip()


def _fold_for_langs(text: str, languages: list[str]) -> str:
    """Fold text using language-aware rules (e.g. Vietnamese đ/Đ -> d without altering sr đ -> dj)."""
    if "vi" in languages and ("đ" in text or "Đ" in text):
        text = text.replace("đ", "d").replace("Đ", "d")
    return fold_for_key(text)


def clean_display(text: str) -> str:
    """Clean display text while preserving natural capitalization & diacritics."""
    s = unicodedata.normalize("NFC", _BIDI_CTRL_RE.sub("", text).replace("\u200b", "").strip())
    s = _HE_NIQQUD_RE.sub("", s)
    s = re.sub(r"\s*\([^)]*\)\s*$", "", s).strip()
    return re.sub(r"\s+", " ", s).strip()


def _strip_prefix_list(s: str, prefixes: list[tuple[str, bool]]) -> str:
    """Strip the longest matching pre-folded prefix token followed by space or apostrophe."""
    for p, is_apos in prefixes:
        if is_apos:
            if s.startswith(p) and len(s) > len(p):
                return s[len(p):].strip()
        else:
            if s.startswith(p + " ") and len(s) > len(p) + 1:
                return s[len(p) + 1:].strip()
    return s


def _strip_fused_prefix_list(s: str, fused_prefixes: list[str]) -> str:
    """Strip fused road-type prefixes (Thai, Lao, Khmer) without requiring a space separator."""
    for fp in fused_prefixes:
        if s.startswith(fp) and len(s) > len(fp):
            rem = s[len(fp):].strip()
            if len(rem.replace(" ", "")) >= 2:
                return rem
    return s


def _strip_suffix_list(s: str, suffixes: list[str]) -> str:
    for sf in suffixes:
        if s.endswith(" " + sf) and len(s) > len(sf) + 1:
            return s[: -(len(sf) + 1)].strip()
    return s


def _strip_fused_german_suffix(s: str, fused_suffixes: list[str]) -> str:
    """Strip fused compound road suffixes (e.g. 'goethestrasse' -> 'goethe', Burmese 'လမ်း')."""
    tokens = s.split()
    if not tokens:
        return s
    last = tokens[-1]
    min_stem = 3 if last.isascii() else 2
    for sf in fused_suffixes:
        if last.endswith(sf) and len(last) >= len(sf) + min_stem:
            stem = last[: -len(sf)]
            # Clean linking 's' only for common Germanic/Dutch/Nordic compound patterns
            if stem.endswith((
                "hofs", "parks", "walds", "bergs", "dorfs", "markts", "turms", "bachs", "felds",
                "dorps", "stations", "konings", "kerks", "slots", "stads", "kyrks", "skogs",
                "nijverheids", "vrijheids", "verzets", "vredes", "weerstands", "bevrijdings",
                "handels", "friedens", "freiheits",
            )):
                stem = stem[:-1]
            if len(stem) >= min_stem:
                tokens[-1] = stem
                return " ".join(tokens)
    return s


def _strip_titles(s: str, titles: list[str], titles_multi: list[str]) -> str:
    """Strip honorific/professional titles while guarding generic single-word nouns."""
    if not titles and not titles_multi:
        return s
    for _ in range(2):
        changed = False
        for t in titles:
            if s.startswith(t + " "):
                rem = s[len(t) + 1 :].strip()
                if len(rem) >= 2:
                    s = rem
                    changed = True
                    break
        if changed:
            continue
        for t in titles_multi:
            if s.startswith(t + " "):
                rem = s[len(t) + 1 :].strip()
                # Require at least 2 remaining tokens so "Don Bosco" / "Doctor Bos" stay distinct
                if len(rem.split()) >= 2:
                    s = rem
                    changed = True
                    break
        if not changed:
            break
    return s


def _strip_affixes(
    key: str,
    prefixes: list[tuple[str, bool]],
    connectors: list[tuple[str, bool]],
    suffixes: list[str],
    directionals: list[str],
    fused_suffixes: list[str],
    fused_prefixes: list[str] | None = None,
) -> str:
    """Strip road-type prefixes, fused prefixes, suffixes, directionals, fused suffixes, and connectors."""
    for _ in range(2):
        nxt = _strip_prefix_list(key, prefixes)
        if nxt == key and fused_prefixes:
            nxt = _strip_fused_prefix_list(key, fused_prefixes)
        if nxt == key:
            break
        key = nxt

    for _ in range(2):
        nxt = _strip_suffix_list(key, suffixes)
        if nxt == key:
            break
        key = nxt

    if directionals:
        dir_pref = [(d, False) for d in directionals]
        cand = _strip_prefix_list(key, dir_pref)
        if cand != key and cand not in _PROTECTED_AFTER_DIR:
            key = cand
        cand_suf = _strip_suffix_list(key, directionals)
        if cand_suf != key and cand_suf not in _PROTECTED_AFTER_DIR:
            key = cand_suf
        key = _strip_suffix_list(key, suffixes)

    if fused_suffixes:
        key = _strip_fused_german_suffix(key, fused_suffixes)

    if connectors:
        key = _strip_prefix_list(key, connectors)

    return key


def _scripts_of(text: str) -> set[str]:
    """Identify coarse writing systems present in raw text before transliteration."""
    scripts: set[str] = set()
    for ch in text:
        code = ord(ch)
        if 0x0530 <= code <= 0x058F:
            scripts.add("armn")
        elif 0x0590 <= code <= 0x05FF:
            scripts.add("he")
        elif 0x0600 <= code <= 0x06FF:
            scripts.add("ar")
        elif 0x0400 <= code <= 0x04FF:
            scripts.add("cyrl")
        elif 0x0370 <= code <= 0x03FF:
            scripts.add("grek")
        elif 0x0900 <= code <= 0x0DFF:
            scripts.add("indic")
        elif 0x0E00 <= code <= 0x0E7F:
            scripts.add("thai")
        elif 0x0E80 <= code <= 0x0EFF:
            scripts.add("lao")
        elif 0x1000 <= code <= 0x109F:
            scripts.add("mymr")
        elif 0x10A0 <= code <= 0x10FF:
            scripts.add("geor")
        elif 0x1780 <= code <= 0x17FF:
            scripts.add("khmr")
        elif ("a" <= ch.lower() <= "z") or (0x00C0 <= code <= 0x024F):
            scripts.add("latn")
    return scripts


def _detect_side_matches(
    raw_side: str,
    languages: list[str],
    rules: dict[str, dict[str, list[str]]],
    scripts: set[str],
) -> tuple[dict[str, tuple[str, bool]], str | None]:
    """Match a bilingual street side against country languages, falling back to other known rules."""
    s = _fold_for_langs(raw_side, languages)
    matches: dict[str, tuple[str, bool]] = {}
    if not s:
        return matches, None

    def _match_lang(
        lang: str,
        min_affix_len: int = 2,
        allow_fused: bool = True,
        min_fused_len: int = 3,
    ) -> tuple[str, bool] | None:
        prefs, conns, sufs, _, fused, fused_pref, _, _ = _prepare_lang_affixes([lang], rules)
        for p, is_apos in prefs:
            if len(p) < min_affix_len:
                continue
            matched = (
                (s.startswith(p) and len(s) > len(p))
                if is_apos
                else (s.startswith(p + " ") and len(s) > len(p) + 1)
            )
            if matched:
                rem = (s[len(p) :] if is_apos else s[len(p) + 1 :]).strip()
                conn_ok = bool(conns and _strip_prefix_list(rem, conns) != rem)
                return ("prefix", conn_ok)
        if fused_pref and allow_fused:
            for fp in fused_pref:
                if len(fp) >= min_affix_len and s.startswith(fp) and len(s[len(fp):].replace(" ", "")) >= 2:
                    return ("prefix", False)
        for sf in sufs:
            if len(sf) >= min_affix_len and s.endswith(" " + sf) and len(s) > len(sf) + 1:
                return ("suffix", False)
        if fused and allow_fused:
            last = s.split()[-1]
            eff_min = min_fused_len if last.isascii() else 2
            for sf in fused:
                if len(sf) >= eff_min and last.endswith(sf) and len(last) >= len(sf) + eff_min:
                    return ("fused", False)
        return None

    for lang in languages:
        hit = _match_lang(lang, min_affix_len=2, allow_fused=True, min_fused_len=3)
        if hit is not None:
            matches[lang] = hit

    if not matches:
        latin_only = scripts == {"latn"}
        for lang in rules:
            if lang in languages:
                continue
            # Require >=3-char affixes (and Latin script + >=4-char fused) outside country languages
            hit = _match_lang(lang, min_affix_len=3, allow_fused=latin_only, min_fused_len=4)
            if hit is not None:
                matches[f"other:{lang}"] = hit
                break

    script_lang: str | None = None
    if "he" in scripts and "ar" not in scripts:
        script_lang = "he"
    elif "ar" in scripts and "he" not in scripts:
        if "ps" in languages and "ar" not in languages and "fa" not in languages:
            script_lang = "ps"
        elif "fa" in languages and "ar" not in languages:
            script_lang = "fa"
        else:
            script_lang = "ar"
    elif "thai" in scripts:
        script_lang = "th"
    elif "lao" in scripts:
        script_lang = "lo"
    elif "mymr" in scripts:
        script_lang = "my"
    elif "khmr" in scripts:
        script_lang = "km"
    elif "geor" in scripts:
        script_lang = "ka"
    elif "armn" in scripts:
        script_lang = "hy"
    elif "grek" in scripts:
        script_lang = "el"
    elif "cyrl" in scripts:
        for cl in _CYRILLIC_LANG_ORDER:
            if cl in languages:
                script_lang = cl
                break
        if script_lang is None:
            script_lang = "cyrl"

    return matches, script_lang


def _pick_side_lang(
    matches: dict[str, tuple[str, bool]],
    other_matches: dict[str, tuple[str, bool]],
    script_lang: str | None,
    languages: list[str],
) -> tuple[str | None, str | None]:
    """Disambiguate shared affixes (e.g. 'Boulevard' in fr+nl) and choose best (kind, lang)."""
    if not matches:
        return None, script_lang

    confirmed = [lang for lang, (_, conn_ok) in matches.items() if conn_ok]
    if confirmed:
        cands = confirmed
    else:
        cands = list(matches.keys())
        if len(cands) > 1 and len(other_matches) == 1:
            other_only = next(iter(other_matches.keys()))
            narrowed = [lang for lang in cands if lang != other_only]
            if narrowed:
                cands = narrowed

    def _lang_rank(lang: str) -> int:
        return languages.index(lang) if lang in languages else 999

    best_lang = min(cands, key=_lang_rank)
    return matches[best_lang][0], best_lang


_LATIN_AR_SPACE_RE = re.compile(r"^([^\u0600-\u06FF]+?)\s+([\u0600-\u06FF].+)$")
_AR_LATIN_SPACE_RE = re.compile(r"^([\u0600-\u06FF][^A-Za-z\u00C0-\u024F]+?)\s+([A-Za-z\u00C0-\u024F].+)$")
_LATIN_LETTER_RE = re.compile(r"[A-Za-z\u00C0-\u024F]")
_NON_LATIN_LANGS = {
    "ar", "fa", "ku", "he", "el", "ru", "uk", "be", "bg", "mk", "am",
    "th", "lo", "my", "km", "ka", "hy", "kk", "ky", "tg", "mn", "ps",
}


def _resolve_bilingual(
    raw_name: str,
    languages: list[str],
    rules: dict[str, dict[str, list[str]]],
) -> str:
    """Resolve dual-language street names ('Rue X - Xstraat', 'Chemin A / Aweg') to one canonical side."""
    if " / " not in raw_name and " - " not in raw_name and " – " not in raw_name and " — " not in raw_name:
        sc = _scripts_of(raw_name)
        if "latn" in sc and "ar" in sc:
            lat_part: str | None = None
            ar_part: str | None = None
            m_la = _LATIN_AR_SPACE_RE.match(raw_name)
            if m_la and not _LATIN_LETTER_RE.search(m_la.group(2)):
                lat_part, ar_part = m_la.group(1).strip(), m_la.group(2).strip()
            else:
                m_al = _AR_LATIN_SPACE_RE.match(raw_name)
                if m_al and not re.search(r"[\u0600-\u06FF]", m_al.group(2)):
                    ar_part, lat_part = m_al.group(1).strip(), m_al.group(2).strip()
            if (
                lat_part
                and ar_part
                and re.search(r"[A-Za-z\u00C0-\u024F]{2,}", lat_part)
            ):
                lat_langs = [lg for lg in languages if lg not in _NON_LATIN_LANGS]
                lat_lang = lat_langs[0] if lat_langs else None
                rank_lat = languages.index(lat_lang) if lat_lang in languages else 999
                ar_lang = next((lg for lg in languages if lg in ("ar", "fa", "ku")), None)
                rank_ar = languages.index(ar_lang) if ar_lang else 999
                primary, fallback = (ar_part, lat_part) if rank_ar < rank_lat else (lat_part, ar_part)
                p_fold = _fold_for_langs(primary, languages)
                f_fold = _fold_for_langs(fallback, languages)
                prefs_p, conns_p, sufs_p, dirs_p, fused_p, fused_pref_p, _, _ = _prepare_lang_affixes(languages, rules)
                p_core = _strip_affixes(p_fold, prefs_p, conns_p, sufs_p, dirs_p, fused_p, fused_pref_p)
                f_core = _strip_affixes(f_fold, prefs_p, conns_p, sufs_p, dirs_p, fused_p, fused_pref_p)
                if p_core and f_core and not _HIGHWAY_CODE_RE.match(p_fold):
                    return primary
                if f_core and not p_core and not _HIGHWAY_CODE_RE.match(f_fold):
                    return fallback
        return raw_name

    cur = raw_name
    for _ in range(2):
        parts = _SLASH_SEP_RE.split(cur)
        sep = "/"
        if len(parts) != 2:
            parts = _DASH_SEP_RE.split(cur)
            sep = "-"
        if len(parts) != 2:
            break
        left, right = parts[0].strip(), parts[1].strip()
        if not left or not right:
            break

        sc_l, sc_r = _scripts_of(left), _scripts_of(right)
        diff_script = bool(sc_l and sc_r and sc_l.isdisjoint(sc_r))

        m_l, sl_l = _detect_side_matches(left, languages, rules, sc_l)
        m_r, sl_r = _detect_side_matches(right, languages, rules, sc_r)
        k_l, lang_l = _pick_side_lang(m_l, m_r, sl_l, languages)
        k_r, lang_r = _pick_side_lang(m_r, m_l, sl_r, languages)

        fold_l, fold_r = _fold_for_langs(left, languages), _fold_for_langs(right, languages)
        same_fold = fold_l == fold_r
        same_core = False
        if not same_fold and k_l is not None and k_r is not None:
            prefs, conns, sufs, dirs, fused, fused_pref, _, _ = _prepare_lang_affixes(languages, rules)
            core_l = _strip_affixes(fold_l, prefs, conns, sufs, dirs, fused, fused_pref)
            core_r = _strip_affixes(fold_r, prefs, conns, sufs, dirs, fused, fused_pref)
            same_core = len(core_l) >= 2 and core_l == core_r

        is_dual = (
            diff_script
            or same_fold
            or same_core
            or (sep == "/" and (k_r is not None or k_l in ("suffix", "fused")))
            or (sep == "-" and (k_r is not None or k_l in ("suffix", "fused")) and (lang_l != lang_r or lang_l is None))
        )
        if not is_dual:
            break

        rank_l = languages.index(lang_l) if lang_l in languages else 999
        rank_r = languages.index(lang_r) if lang_r in languages else 999
        if (
            rank_r == rank_l
            and diff_script
            and "indic" in sc_l
            and "latn" in sc_r
            and languages
            and languages[0] not in _NON_LATIN_LANGS
        ):
            primary, fallback = right, left
        else:
            primary, fallback = (right, left) if rank_r < rank_l else (left, right)

        primary_fold = fold_for_key(primary)
        if not primary_fold or _HIGHWAY_CODE_RE.match(primary_fold):
            cur = fallback
        else:
            cur = primary

    return cur


def normalize_street(
    raw_name: Any,
    languages: list[str],
    rules: dict[str, dict[str, list[str]]] | None = None,
) -> tuple[str, str, bool]:
    """Normalize a street name for the given country languages.

    Returns:
        (norm_key, display_name, is_numbered)
        If the street is empty, a highway route code, or noise, norm_key is "".
    """
    if not isinstance(raw_name, str):
        return "", "", False
    raw = raw_name.strip()
    if not raw or len(raw) < 2:
        return "", "", False

    # Strip trailing parenthetical disambiguations like "(tratto nord)"
    no_paren = re.sub(r"\s*\([^)]*\)\s*$", "", raw).strip()
    if not no_paren:
        return "", "", False

    if rules is None:
        rules = load_lang_rules()

    chosen = _resolve_bilingual(no_paren, languages, rules)

    # Guard Vietnamese hero surname Ngô (Ngô Quyền, Ngô Gia Tự) while stripping alley prefix Ngõ (with tilde)
    fold_src = chosen
    if "vi" in languages:
        nfc_c = unicodedata.normalize("NFC", chosen)
        fold_src = re.sub(r"^(?:ngõ|ngo(?=\s+\d))\s+", "", nfc_c, count=1, flags=re.IGNORECASE)
    key = _fold_for_langs(fold_src, languages)
    if not key:
        return "", "", False

    # Drop motorway/highway route references (e.g. "SS16", "A1", "D940", "SP12", "NY 17")
    if _HIGHWAY_CODE_RE.match(key):
        return "", "", False

    is_br = "pt_br" in languages
    is_latam_es = "es_latam" in languages
    is_us = "en_us" in languages
    is_tr = "tr" in languages
    is_in = "en_in" in languages
    is_me_ar = "ar" in languages or "ku" in languages
    is_fa = "fa" in languages
    is_id_ms = "id" in languages or "ms" in languages
    is_vi = "vi" in languages
    is_th = "th" in languages
    is_km = "km" in languages
    is_tl = "tl" in languages
    is_au_nz = "en_au" in languages
    is_ca_eu = any(lg in languages for lg in ("kk", "uz", "ky", "tg", "tk", "mn", "ka", "hy", "az", "ps"))
    if is_us and _US_HIGHWAY_RE.match(key):
        return "", "", False
    if is_au_nz and _AU_NZ_HIGHWAY_RE.match(key):
        return "", "", False
    if is_ca_eu:
        if _CA_EU_HIGHWAY_RE.match(key):
            return "", "", False
        if _CA_EU_NUMERIC_RE.match(key):
            return "", clean_display(chosen), True
    if is_id_ms:
        if _ID_MS_NOISE_RE.match(key):
            return "", "", False
        if _ID_MS_GRID_RE.match(key):
            return "", clean_display(chosen), True
    if is_vi:
        if _VI_HIGHWAY_RE.match(key) or _VI_NOISE_RE.match(key):
            return "", "", False
        if not _VI_HIST_DATE_RE.match(key) and _VI_NUMERIC_RE.match(key):
            return "", clean_display(chosen), True
    if is_th:
        if _TH_HIGHWAY_RE.match(key) or _TH_NOISE_RE.match(key):
            return "", "", False
        if _TH_NUMERIC_RE.match(key):
            return "", clean_display(chosen), True
    if is_km:
        if _KM_HIGHWAY_RE.match(key):
            return "", "", False
        if _KM_NUMERIC_RE.match(key):
            return "", clean_display(chosen), True
    if is_tl and _TL_NUMERIC_RE.match(key):
        return "", clean_display(chosen), True
    if is_tr and (_TR_HIGHWAY_RE.match(key) or _TR_NOISE_RE.match(key)):
        return "", "", False
    if is_me_ar:
        if _ME_AR_NOISE_RE.match(key):
            return "", "", False
        if _ME_AR_GRID_RE.match(key):
            return "", clean_display(chosen), True
    if is_fa:
        if _FA_NOISE_RE.match(key):
            return "", "", False
        if _FA_ORDINAL_WORDS_RE.match(key) or _ME_AR_GRID_RE.match(key):
            return "", clean_display(chosen), True
    if is_in:
        if _IN_HIGHWAY_RE.match(key) or _IN_NOISE_RE.match(key):
            return "", "", False
        if _IN_NUMERIC_RE.match(key):
            return "", clean_display(chosen), True
    if is_br:
        if _BR_HIGHWAY_RE.match(key) or _BR_NOISE_RE.match(key):
            return "", "", False
        if _BR_ORDINAL_STREET_RE.match(key) or _BR_GRID_CODE_RE.match(key):
            return "", clean_display(chosen), True
        key = _BR_ORDINAL_PREFIX_RE.sub("", key).strip()
    if is_latam_es:
        if _ES_LATAM_HIGHWAY_RE.match(key) or _ES_LATAM_NOISE_RE.match(key):
            return "", "", False
        if _ES_LATAM_ORDINAL_STREET_RE.match(key):
            return "", clean_display(chosen), True
        key = _ES_LATAM_ORDINAL_PREFIX_RE.sub("", key).strip()
    if "en" in languages and not is_in:
        key = _EN_ADDR_PREFIX_RE.sub("", key, count=1).strip()

    prefixes, connectors, suffixes, directionals, fused_suffixes, fused_prefixes, titles, titles_multi = (
        _prepare_lang_affixes(languages, rules)
    )

    key = _strip_affixes(key, prefixes, connectors, suffixes, directionals, fused_suffixes, fused_prefixes)

    if is_br or is_latam_es:
        nxt = _strip_prefix_list(key, prefixes)
        if nxt != key:
            key = _strip_prefix_list(nxt, connectors) if connectors else nxt

    # Strip honorific/academic/military titles (must stay AFTER connectors so "de Gaulle" keeps "de")
    key = _strip_titles(key, titles, titles_multi)

    # Strip trailing Hebrew alley/segment numbers or standalone trailing 1-3 digit sub-numbers
    if "he" in languages:
        key = re.sub(r"\s+סמט(?:ה|ת)?\s*\d+\s*$", "", key).strip()
        key = re.sub(r"\s+סמ'?\s*\d+\s*$", "", key).strip()

    key = re.sub(r"\s+", " ", key).strip()
    if not key:
        return "", "", False

    if is_br:
        if _BR_HIGHWAY_RE.match(key) or _BR_NOISE_RE.match(key):
            return "", "", False
        if _BR_GRID_CODE_RE.match(key):
            return "", clean_display(chosen), True
    if is_latam_es:
        if _ES_LATAM_HIGHWAY_RE.match(key) or _ES_LATAM_NOISE_RE.match(key):
            return "", "", False
        if _ES_LATAM_ORDINAL_STREET_RE.match(key) or _ES_LATAM_GRID_NUM_RE.match(key):
            return "", clean_display(chosen), True
        cand_q = _ES_LATAM_TRAILING_QUAD_RE.sub("", key).strip()
        if cand_q and cand_q != key and cand_q != "no lo" and len(cand_q) >= 2:
            key = cand_q
            if _PURE_NUMERIC_RE.match(key) or _ES_LATAM_GRID_NUM_RE.match(key) or _ES_LATAM_ORDINAL_STREET_RE.match(key):
                return "", clean_display(chosen), True

    if is_tr:
        if _TR_HIGHWAY_RE.match(key) or _TR_NOISE_RE.match(key):
            return "", "", False
        if _TR_NUMERIC_RE.match(key):
            return "", clean_display(chosen), True
    if is_in:
        if _IN_HIGHWAY_RE.match(key) or _IN_NOISE_RE.match(key):
            return "", "", False
        if _IN_NUMERIC_RE.match(key):
            return "", clean_display(chosen), True
        cand_sub = _IN_SUBLANE_RE.sub("", key).strip()
        if cand_sub != key and len(cand_sub) >= 3 and any(ch.isalpha() for ch in cand_sub):
            key = cand_sub
        cand_ord = _IN_ORDINAL_SUB_RE.sub("", key).strip()
        if cand_ord != key and len(cand_ord) >= 3 and any(ch.isalpha() for ch in cand_ord):
            key = cand_ord
        if _IN_HIGHWAY_RE.match(key) or _IN_NOISE_RE.match(key):
            return "", "", False
        if _IN_NUMERIC_RE.match(key):
            return "", clean_display(chosen), True
    if "fr" in languages:
        if _FR_TERRITORIAL_HWY_RE.match(key):
            return "", "", False
        if _FR_ORDINAL_STREET_RE.match(key) or _FR_AFRICA_GRID_RE.match(key):
            return "", clean_display(chosen), True
    if is_au_nz and key == "the":
        orig_folded = _fold_for_langs(fold_src, languages)
        if orig_folded.startswith("the "):
            rest = orig_folded[4:].strip()
            if rest and not _AU_NZ_HIGHWAY_RE.match(rest):
                key = rest
    if "pt" in languages and not is_br and _PT_AFRICA_GRID_RE.match(key):
        return "", clean_display(chosen), True
    if "en" in languages and (_CA_GRID_RE.match(key) or _ET_GRID_RE.match(key)):
        return "", clean_display(chosen), True

    if is_me_ar:
        if _ME_AR_NOISE_RE.match(key):
            return "", "", False
        if _ME_AR_GRID_RE.match(key):
            return "", clean_display(chosen), True
        cand_sub = _ME_AR_SUB_ALLEY_RE.sub("", key).strip()
        if cand_sub != key and len(cand_sub) >= 2 and any(ch.isalpha() for ch in cand_sub):
            key = cand_sub
        if _ME_AR_NOISE_RE.match(key):
            return "", "", False
        if _ME_AR_GRID_RE.match(key):
            return "", clean_display(chosen), True

    if is_fa:
        if _FA_NOISE_RE.match(key):
            return "", "", False
        if _FA_ORDINAL_WORDS_RE.match(key) or _ME_AR_GRID_RE.match(key):
            return "", clean_display(chosen), True
        cand_m = _FA_METRI_PREF_RE.sub("", key, count=1).strip()
        if cand_m != key and len(cand_m) >= 2 and any(ch.isalpha() for ch in cand_m):
            key = cand_m
        cand_fa = _FA_SUB_ALLEY_RE.sub("", key).strip()
        if cand_fa != key and len(cand_fa) >= 2 and any(ch.isalpha() for ch in cand_fa):
            key = cand_fa
        if _FA_NOISE_RE.match(key):
            return "", "", False
        if _FA_ORDINAL_WORDS_RE.match(key) or _ME_AR_GRID_RE.match(key):
            return "", clean_display(chosen), True

    if is_id_ms:
        if _ID_MS_NOISE_RE.match(key):
            return "", "", False
        if _ID_MS_GRID_RE.match(key):
            return "", clean_display(chosen), True
    if is_vi:
        if _VI_HIGHWAY_RE.match(key) or _VI_NOISE_RE.match(key):
            return "", "", False
        if not _VI_HIST_DATE_RE.match(key) and _VI_NUMERIC_RE.match(key):
            return "", clean_display(chosen), True
    if is_th:
        if _TH_HIGHWAY_RE.match(key) or _TH_NOISE_RE.match(key):
            return "", "", False
        if _TH_NUMERIC_RE.match(key):
            return "", clean_display(chosen), True
    if is_km:
        if _KM_HIGHWAY_RE.match(key):
            return "", "", False
        if _KM_NUMERIC_RE.match(key):
            return "", clean_display(chosen), True
    if is_tl and _TL_NUMERIC_RE.match(key):
        return "", clean_display(chosen), True
    if is_ca_eu:
        if _CA_EU_HIGHWAY_RE.match(key):
            return "", "", False
        if _CA_EU_NUMERIC_RE.match(key):
            return "", clean_display(chosen), True

    # Check if purely numeric / ordinal street (e.g. "42", "1st", "10a")
    if _PURE_NUMERIC_RE.match(key):
        return "", clean_display(chosen), True

    # Drop single-character leftovers
    if len(key) < 2:
        return "", "", False

    return key, clean_display(chosen), False


def _top_two_counts(ctr: Counter[str]) -> tuple[str, int, int]:
    top = ctr.most_common(2)
    best_k, best_w = top[0]
    second_w = top[1][1] if len(top) > 1 else 0
    return best_k, best_w, second_w


_ISO_LANG_TAG_RE = re.compile(r"^[a-z]{2,3}$")


def resolve_country_lang_tags(country_cfg: dict[str, Any]) -> list[tuple[str, list[str]]]:
    """Resolve ordered (overture_iso_tag, rule_languages) pairs for any country config."""
    custom = country_cfg.get("lang_tags")
    if isinstance(custom, dict):
        pairs = [(tag, [rule_lang]) for tag, rule_lang in custom.items()]
    else:
        raw_langs = country_cfg.get("languages", [])
        iso_tags = list(dict.fromkeys(lg for lg in raw_langs if "_" not in lg))
        if len(iso_tags) == 1:
            pairs = [(iso_tags[0], list(raw_langs))]
        else:
            pairs = [(lg, [lg]) for lg in iso_tags]
    for tag, _ in pairs:
        if not _ISO_LANG_TAG_RE.match(tag):
            raise ValueError(f"Invalid Overture language tag {tag!r} in {country_cfg.get('code')}")
    return pairs


def _is_morph_variant(a: str, b: str) -> bool:
    """Return True if two normalized keys appear to be spelling/inflectional variants."""
    if a == b:
        return True
    if a.startswith(b) or b.startswith(a):
        return min(len(a), len(b)) >= 3
    return difflib.SequenceMatcher(None, a, b).ratio() >= 0.72


def build_multilingual_equiv_map(
    lang_tuples: Iterable[dict[str, str]],
    languages: list[str],
    rules: dict[str, dict[str, list[str]]] | None = None,
    key_freq_hint: dict[str, int] | None = None,
    tag_rule_langs: dict[str, list[str]] | None = None,
) -> tuple[dict[str, str], dict[str, set[str]]]:
    """Build precision-filtered cross-language street equivalence clusters from Overture tags.

    Each language tag is normalized strictly under its own language's rules before
    inferring cross-language equivalences via mutual-best and dominant-pair filtering.
    """
    if rules is None:
        rules = load_lang_rules()
    freq = key_freq_hint or {}
    rule_map = tag_rule_langs or {lg: [lg] for lg in languages}

    by_lp: dict[tuple[str, str], dict[str, Counter[str]]] = defaultdict(lambda: defaultdict(Counter))
    for tup in lang_tuples:
        vals: dict[str, str] = {}
        for lang in languages:
            raw_val = tup.get(lang)
            if isinstance(raw_val, str) and raw_val.strip():
                k, _, _ = normalize_street(raw_val, rule_map.get(lang, [lang]), rules)
                if k:
                    vals[lang] = k
        present = sorted(vals.keys())
        for i, l1 in enumerate(present):
            k1 = vals[l1]
            for l2 in present[i + 1 :]:
                k2 = vals[l2]
                # Record identity pairs (k1 == k2) too so homonyms/renames do not look like 100% translations
                by_lp[(l1, l2)][k1][k2] += 1
                by_lp[(l2, l1)][k2][k1] += 1

    sorted_langs = sorted(set(languages))
    edges: list[tuple[str, str]] = []
    for i, l1 in enumerate(sorted_langs):
        for l2 in sorted_langs[i + 1 :]:
            fwd = by_lp.get((l1, l2))
            rev = by_lp.get((l2, l1))
            if not fwd or not rev:
                continue
            for k1, ctr1 in fwd.items():
                tot1 = sum(ctr1.values())
                best_k2, best_w1, second_w1 = _top_two_counts(ctr1)
                for k2, w in ctr1.items():
                    if k1 == k2:
                        continue
                    ctr2 = rev[k2]
                    tot2 = sum(ctr2.values())
                    best_k1, best_w2, second_w2 = _top_two_counts(ctr2)
                    sb1 = k2 == best_k2 and best_w1 > second_w1
                    sb2 = k1 == best_k1 and best_w2 > second_w2
                    is_mutual = sb1 and sb2 and (w >= 2 or (tot1 == 1 and tot2 == 1))
                    is_dominant = w >= 2 and (
                        (sb1 and w / tot1 >= 0.6 and (best_k1 == k1 or _is_morph_variant(k1, best_k1)))
                        or (sb2 and w / tot2 >= 0.6 and (best_k2 == k2 or _is_morph_variant(k2, best_k2)))
                    )
                    if is_mutual or is_dominant:
                        edges.append((k1, k2))

    parent: dict[str, str] = {}

    def _find(x: str) -> str:
        while parent.get(x, x) != x:
            parent[x] = parent.get(parent[x], parent[x])
            x = parent[x]
        return x

    for a, b in edges:
        ra, rb = _find(a), _find(b)
        if ra == rb:
            continue
        if (-freq.get(rb, 0), len(rb), rb) < (-freq.get(ra, 0), len(ra), ra):
            ra, rb = rb, ra
        parent[rb] = ra

    groups_all: dict[str, set[str]] = defaultdict(set)
    for k in list(parent.keys()):
        root = _find(k)
        groups_all[root].add(k)
        groups_all[root].add(root)

    groups = {root: members for root, members in groups_all.items() if len(members) >= 2}
    canon_map = {k: root for root, members in groups.items() for k in members}
    return canon_map, groups


def normalize_street_with_tags(
    raw_primary: Any,
    lang_names: dict[str, Any] | None,
    languages: list[str],
    rules: dict[str, dict[str, list[str]]] | None = None,
    equiv_map: dict[str, str] | None = None,
    key_freq_hint: dict[str, int] | None = None,
    tag_rule_langs: dict[str, list[str]] | None = None,
) -> tuple[str, str, str, bool]:
    """Normalize a street using per-language Overture name tags when available.

    Returns:
        (canon_key, orig_key, display_name, is_numbered)
    """
    if rules is None:
        rules = load_lang_rules()

    has_bi_sep = isinstance(raw_primary, str) and bool(_BILINGUAL_SEP_RE.search(raw_primary))
    cands: list[tuple[str, str, str]] = []
    numbered_disp = ""

    prim_cand: tuple[str, str, str] | None = None
    is_num_p = False
    if not has_bi_sep:
        kp, dp, is_num_p = normalize_street(raw_primary, languages, rules)
        if kp:
            ckp = equiv_map.get(kp, kp) if equiv_map else kp
            prim_cand = (ckp, kp, dp)
        elif is_num_p:
            numbered_disp = dp

    raw_fold_p = fold_for_key(raw_primary) if (is_num_p and isinstance(raw_primary, str)) else ""
    if lang_names:
        tag_order = list(tag_rule_langs.keys()) if tag_rule_langs else languages
        first_val = lang_names.get(tag_order[0]) if tag_order else None
        first_tag_present = isinstance(first_val, str) and bool(first_val.strip())
        if prim_cand is not None and not first_tag_present:
            cands.append(prim_cand)
        for lang in tag_order:
            val = lang_names.get(lang)
            if not (isinstance(val, str) and val.strip()):
                continue
            if is_num_p and (fold_for_key(val) == raw_fold_p or normalize_street(val, languages, rules)[2]):
                continue
            rule_langs = tag_rule_langs.get(lang, [lang]) if tag_rule_langs else [lang]
            k, d, is_num = normalize_street(val, rule_langs, rules)
            if k:
                ck = equiv_map.get(k, k) if equiv_map else k
                cands.append((ck, k, d))
            elif is_num and not numbered_disp:
                numbered_disp = d
        if prim_cand is not None and first_tag_present:
            cands.append(prim_cand)
    elif prim_cand is not None:
        cands.append(prim_cand)

    if cands:
        if key_freq_hint:
            best = min(
                enumerate(cands),
                key=lambda ic: (-key_freq_hint.get(ic[1][0], 0), ic[0]),
            )[1]
        else:
            best = cands[0]
        return best[0], best[1], best[2], False
    if numbered_disp:
        return "", "", numbered_disp, True
    if has_bi_sep:
        k, d, is_num = normalize_street(raw_primary, languages, rules)
        if not k:
            return "", "", d, is_num
        ck = equiv_map.get(k, k) if equiv_map else k
        return ck, k, d, False
    return "", "", "", False
