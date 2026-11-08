"""Validators for what spaCy and the LLM propose.

en_core_web_sm was trained on news prose. Handed the text of an invoice, which
is a column of short lines, it reads capitalised tokens as organisations and
digit runs as dates: 'AED', 'SUBTOTAL' and 'TRN' came back as parties and a
postcode as a date. There is no score to threshold on (the transition-based
NER has none, and its beam mode returns different and worse spans at 1.0), so
what a proposal claims to be is checked against what it has to be.

The name rule is deliberately about whole values: a value goes only when
EVERY word in it is a heading, a currency code or a legal suffix. 'Tax' is a
column heading; 'Federal Tax Authority' is a party.
"""
from __future__ import annotations

import re
from datetime import date
from typing import Any

from app.pii_detectors import normalise

_MONTHS = {
    name: number
    for number, names in enumerate((
        ("jan", "january"), ("feb", "february"), ("mar", "march"),
        ("apr", "april"), ("may",), ("jun", "june"), ("jul", "july"),
        ("aug", "august"), ("sep", "sept", "september"), ("oct", "october"),
        ("nov", "november"), ("dec", "december"),
    ), start=1)
    for name in names
}
# Arabic: the months as the Gulf and Egypt write them, then the Levantine names,
# each with and without its hamza.
_MONTHS.update({
    "يناير": 1, "فبراير": 2, "مارس": 3, "أبريل": 4, "ابريل": 4, "إبريل": 4,
    "مايو": 5, "يونيو": 6, "يونيه": 6, "يوليو": 7, "يوليه": 7, "أغسطس": 8,
    "اغسطس": 8, "سبتمبر": 9, "أكتوبر": 10, "اكتوبر": 10, "نوفمبر": 11,
    "ديسمبر": 12,
    "كانون الثاني": 1, "شباط": 2, "آذار": 3, "اذار": 3, "نيسان": 4, "أيار": 5,
    "ايار": 5, "حزيران": 6, "تموز": 7, "آب": 8, "اب": 8, "أيلول": 9, "ايلول": 9,
    "تشرين الأول": 10, "تشرين الاول": 10, "تشرين الثاني": 11,
    "كانون الأول": 12, "كانون الاول": 12,
})
_MIN_YEAR, _MAX_YEAR = 1900, 2100
# "January 15" names a day in a year it does not say. A leap year, so that
# 29 February is a date.
_NO_YEAR = 2000

_MONTH_WORD = r"([^\W\d_]+(?: (?:الثاني|الأول|الاول))?)"
_ORDINAL_RE = re.compile(r"(?<=\d)(?:st|nd|rd|th)\b")
_DATE_FILLER_RE = re.compile(
    r"\b(?:the|day|of|on|dated"
    r"|mon(?:day)?|tue(?:s|sday)?|wed(?:s|nesday)?|thu(?:r|rs|rsday)?"
    r"|fri(?:day)?|sat(?:urday)?|sun(?:day)?"
    r"|يوم|الأحد|الاحد|الإثنين|الاثنين|الثلاثاء|الأربعاء|الاربعاء|الخميس|الجمعة|السبت"
    r")\b\.?|[,،]"
)
_TIME_RE = re.compile(
    r"[t ]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?: ?[ap]m)?"
    r"(?: ?(?:z|utc|gmt|[+-]\d{2}(?::?\d{2})?))?$"
)
_GREGORIAN_ERA_RE = re.compile(r"(?<=\d) ?م$")  # 2024م: of the Common Era
_DAY_MONTH_YEAR_RE = re.compile(r"(\d{1,2})[ \-/.]" + _MONTH_WORD + r"\.?[ \-/.](\d{4}|\d{2})")
_MONTH_DAY_YEAR_RE = re.compile(_MONTH_WORD + r"\.?[ \-/.](\d{1,2})[ \-/.](\d{4})")
_MONTH_YEAR_RE = re.compile(_MONTH_WORD + r"\.? (\d{4})")
_DAY_MONTH_RE = re.compile(r"(\d{1,2})[ \-/.]" + _MONTH_WORD + r"\.?")
_MONTH_DAY_RE = re.compile(_MONTH_WORD + r"\.?[ \-/.](\d{1,2})")
_ISO_RE = re.compile(r"(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})")
_NUMERIC_RE = re.compile(r"(\d{1,2})([-/.])(\d{1,2})\2(\d{4}|\d{2})")


def _real_date(year: int, month: int, day: int) -> date | None:
    if year < 100:
        year += 2000
    if not _MIN_YEAR <= year <= _MAX_YEAR:
        return None
    try:
        return date(year, month, day)
    except ValueError:
        return None


def parse_date(value: str) -> date | None:
    """The calendar date `value` writes out, or None. A date has to read like
    one: a bare run of digits is an identifier until something says otherwise,
    and a bare year or "30 days" is not a date anyone can put in a diary. A day
    and month with no year are one, and come back in _NO_YEAR."""
    text = _DATE_FILLER_RE.sub(" ", _ORDINAL_RE.sub("", normalise(value).lower()))
    text = " ".join(text.split())
    text = _GREGORIAN_ERA_RE.sub("", _TIME_RE.sub("", text))

    if m := _DAY_MONTH_YEAR_RE.fullmatch(text):
        month = _MONTHS.get(m[2])
        return _real_date(int(m[3]), month, int(m[1])) if month else None
    if m := _MONTH_DAY_YEAR_RE.fullmatch(text):
        month = _MONTHS.get(m[1])
        return _real_date(int(m[3]), month, int(m[2])) if month else None
    if m := _MONTH_YEAR_RE.fullmatch(text):
        month = _MONTHS.get(m[1])
        return _real_date(int(m[2]), month, 1) if month else None
    if m := _DAY_MONTH_RE.fullmatch(text):
        month = _MONTHS.get(m[2])
        return _real_date(_NO_YEAR, month, int(m[1])) if month else None
    if m := _MONTH_DAY_RE.fullmatch(text):
        month = _MONTHS.get(m[1])
        return _real_date(_NO_YEAR, month, int(m[2])) if month else None
    if m := _ISO_RE.fullmatch(text):
        return _real_date(int(m[1]), int(m[2]), int(m[3]))
    if m := _NUMERIC_RE.fullmatch(text):
        first, second, year = int(m[1]), int(m[3]), int(m[4])
        return _real_date(year, second, first) or _real_date(year, first, second)
    return None


# ISO 4217 active codes.
_CURRENCY_CODES = frozenset((
    "AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BGN BHD BIF BMD BND "
    "BOB BRL BSD BTN BWP BYN BZD CAD CDF CHF CLP CNY COP CRC CUP CVE CZK DJF "
    "DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD "
    "HNL HRK HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW "
    "KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU "
    "MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR "
    "PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SOS SRD SSP "
    "STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS "
    "VES VND VUV WST XAF XCD XOF XPF YER ZAR ZMW ZWL"
).split())

_TABLE_COLUMNS = frozenset((
    "ITEM ITEMS QTY QUANTITY RATE UNIT UNITS PRICE AMOUNT AMT DISCOUNT "
    "DESCRIPTION DESC TOTAL TOTALS SUBTOTAL SUB GRAND NET GROSS BALANCE DUE "
    "PAID TAX TAXES VAT GST SKU CODE NO NUMBER SR PCS EACH HRS HOURS"
).split())

_DOCUMENT_LABELS = frozenset((
    "INVOICE INVOICES QUOTE QUOTES QUOTATION QUOTATIONS RECEIPT RECEIPTS "
    "ESTIMATE PROFORMA CREDIT DEBIT NOTE NOTES STATEMENT PURCHASE ORDER ORDERS "
    "PO LPO DELIVERY DATE DATED TERMS CONDITIONS PAYMENT PAYMENTS BILL BILLED "
    "BILLING SHIP SHIPPED SHIPPING TO FROM CUSTOMER CLIENT VENDOR SUPPLIER "
    "SELLER BUYER ADDRESS PHONE TEL TELEPHONE FAX MOBILE EMAIL E-MAIL WEBSITE "
    "PAGE REF REFERENCE SIGNATURE AUTHORIZED AUTHORISED STAMP BANK DETAILS "
    "ACCOUNT ACCT IBAN SWIFT BIC BRANCH TRN TIN EIN ID NA N/A"
).split())

_LEGAL_SUFFIXES = frozenset((
    "LLC L.L.C FZE FZCO FZC FZ-LLC DMCC PJSC PSC LTD LIMITED INC CORP CO "
    "COMPANY GMBH PLC WLL"
).split())

_HEADINGS = _TABLE_COLUMNS | _DOCUMENT_LABELS | _LEGAL_SUFFIXES

# Labels that are also given names. On its own and not in capitals, it is the name.
_NAMES_AMONG_THE_HEADINGS = frozenset(("BILL",))

# A product or line-item code: k120, A1234, SKU-1. Two digits or a hyphen, so
# G4S and 3M stay names.
_PRODUCT_CODE_RE = re.compile(r"[A-Za-z]{1,3}\d{2,}[A-Za-z]?|[A-Za-z]+-\d+")
_EDGE_PUNCTUATION_RE = re.compile(r"^[^\w]+|[^\w]+$")


def _not_a_name(word: str, *, alone: bool) -> bool:
    # A code is written in capitals. Bob, Ron and Sar are people.
    if word in _CURRENCY_CODES:
        return True
    upper = word.upper()
    if alone and upper in _NAMES_AMONG_THE_HEADINGS and word != upper:
        return False
    return upper in _HEADINGS


def is_plausible_name(value: str) -> bool:
    """False for what is plainly not the name of a person, party or place."""
    words = [w for w in (_EDGE_PUNCTUATION_RE.sub("", t) for t in value.split()) if w]
    if not words or not any(c.isalpha() for c in value):
        return False
    if all(_not_a_name(w, alone=len(words) == 1) for w in words):
        return False
    if len(words) == 1:
        return len(words[0]) > 1 and not _PRODUCT_CODE_RE.fullmatch(words[0])
    # "TA L", "Q U O T E S": a heading OCR spelled out letter by letter. It
    # comes out in capitals; Li Na, Wu Li and HP Co are written as words.
    return (not all(len(w) <= 2 for w in words)
            or any(len(w) == 2 and w.istitle() for w in words))


# A span the model ran across lines is usually a label glued to the value
# under it, so these are judged line by line. An address is meant to span
# lines and is judged whole.
_LINE_BY_LINE_TYPES = frozenset({"party_name", "name"})
_WHOLE_VALUE_TYPES = frozenset({"jurisdiction", "address"})
_LINE_RE = re.compile(r"[^\r\n]+")


def validated(entity: dict[str, Any]) -> list[dict[str, Any]]:
    """What survives of one proposed entity: nothing, itself, or for a span
    across lines one entity per line that is a name, with its true offsets."""
    entity_type = entity["entity_type"]
    value = entity["entity_value"]
    if entity_type == "effective_date":
        return [entity] if parse_date(value) else []
    if entity_type in _WHOLE_VALUE_TYPES:
        return [entity] if is_plausible_name(value) else []
    if entity_type not in _LINE_BY_LINE_TYPES:
        return [entity]

    out = []
    for line in _LINE_RE.finditer(value):
        name = line.group().strip()
        if is_plausible_name(name):
            start = entity["start_offset"] + line.start() + line.group().index(name)
            out.append({**entity, "entity_value": name,
                        "start_offset": start, "end_offset": start + len(name)})
    return out
