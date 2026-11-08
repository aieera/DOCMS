"""Validated detectors for structured PII: phone, IBAN, UAE TRN, Emirates ID.

A regex alone cannot tell a phone number from an order number, so each
detector finds a candidate and then validates it: the numbering plan, the
IBAN registry length and mod-97 checksum, the Emirates ID check digit, or a
label beside the value. Pure functions, no I/O, so the NER task and the
compliance scan share one definition of what these things look like.

`confidence` is the strength of that evidence on a fixed scale, not a
statistical probability:

  0.99  IBAN: registered country, registered length, mod-97 passes
  0.97  Emirates ID: printed format and check digit
  0.95  +971 number on the UAE plan; 15-digit TRN beside its label
  0.90  other +country number; UAE 05x mobile; Emirates ID check digit, unformatted
  0.85  UAE landline, with separators or a label
  0.80  formatted North American number; any number beside a phone label
  0.75  15 digits starting 100, no label: the shape of a TRN and nothing more
  0.60  Emirates ID format, check digit fails
  0.50  the document labels the value as an IBAN, TRN or Emirates ID, and the
        value fails validation

The last two exist because of scans: one misread character fails a checksum,
and the value is still somebody's bank details. They are surfaced for a
person to judge, at a confidence that says so.

Arabic-Indic digits are matched through a one-to-one translation, so offsets
into the normalised text are offsets into the source and `value` keeps the
digits the document printed.
"""
from __future__ import annotations

import re
from dataclasses import dataclass

# Digits, the invisible bidi controls Arabic PDFs scatter through numbers,
# no-break spaces and typographic hyphens, each to a single ASCII character.
# One code point to one code point: this must never change the text's length.
_NORMALISE: dict[int, int] = {}
for _zero in (0x0660, 0x06F0):  # Arabic-Indic, Extended Arabic-Indic
    for _i in range(10):
        _NORMALISE[_zero + _i] = ord("0") + _i
for _cp in (0x00A0, 0x2007, 0x2009, 0x202F, 0x200E, 0x200F,
            0x202A, 0x202B, 0x202C, 0x202D, 0x202E,
            0x2066, 0x2067, 0x2068, 0x2069):
    _NORMALISE[_cp] = ord(" ")
for _cp in (0x2010, 0x2011, 0x2012, 0x2013, 0x2014, 0x2212):
    _NORMALISE[_cp] = ord("-")


def normalise(text: str) -> str:
    """ASCII digits, spaces and hyphens, offset for offset with `text`."""
    return text.translate(_NORMALISE)


_LABEL_TAIL = r"\s*(?:no\.?|nr\.?|number|num|#)?\s*[:#.\-]*\s*"

_ID_LABEL_RE = re.compile(
    r"\b(?:order|invoice|inv|bill|quote|quotation|estimate|receipt|voucher|"
    r"po|p\.o\.|lpo|ref|reference|tracking|awb|shipment|delivery|dn|grn|"
    r"sku|serial|batch|lot|part|item|product|model|contract|case|ticket|"
    r"claim|policy|customer|cust|client|member|account|acct|a/c|"
    r"transaction|txn|طلب|الطلب|فاتورة|الفاتورة|مرجع|المرجع)\b\.?"
    r"\s*(?:no\.?|nr\.?|number|num|id|code|#)?\s*[:#.\-]*\s*$",
    re.IGNORECASE,
)
# Among those labels, the ones that can name a person rather than the record
# itself: "Customer: 050 123 4567" is how to reach them. With "no" or "id" after
# it, as _ID_LABEL_RE also allows, the value is the record's number after all.
_PERSON_LABEL_RE = re.compile(
    r"\b(?:customer|cust|client|member)\b\.?\s*[:\-]*\s*$",
    re.IGNORECASE,
)
_PHONE_LABEL_RE = re.compile(
    r"(?:\b(?:phone|ph|telephone|tel|mobile|mob|cell|cellphone|whats\s?app|"
    r"fax|contact|call)\b\.?|هاتف|الهاتف|جوال|الجوال|موبايل|تليفون|تلفون|"
    r"فاكس|الفاكس)" + _LABEL_TAIL + "$",
    re.IGNORECASE,
)
_EMIRATES_ID_LABEL_RE = re.compile(
    r"(?:\bemirates\s+id\b|\beid\b|\bnational\s+id\b|\bid\s*(?:no\.?|number|#)"
    r"|رقم\s+الهوية|الهوية\s+الإماراتية|الهوية)" + _LABEL_TAIL + "$",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class Detection:
    entity_type: str   # phone | iban | trn | emirates_id
    value: str         # exactly as the document printed it
    start: int
    end: int
    confidence: float


def _line_before(text: str, start: int, window: int = 48) -> str:
    """What precedes `start` on its own line: where a label sits. A value on
    the next line down is someone else's label in a table layout."""
    return text[max(0, start - window):start].rsplit("\n", 1)[-1]


def _overlaps(start: int, end: int, claimed: list[tuple[int, int]]) -> bool:
    return any(start < b and end > a for a, b in claimed)


def luhn_ok(digits: str) -> bool:
    total = 0
    for i, ch in enumerate(reversed(digits)):
        d = int(ch)
        if i % 2 == 1:
            d *= 2
            if d > 9:
                d -= 9
        total += d
    return total % 10 == 0


# ---- Emirates ID: 784-YYYY-NNNNNNN-C ------------------------------------

_EMIRATES_ID_RE = re.compile(r"(?<![\w-])784([- ]?)(\d{4})\1(\d{7})\1(\d)(?![\w-])")


def _emirates_id_confidence(text: str, m: re.Match[str]) -> float | None:
    if not 1900 <= int(m.group(2)) <= 2100:  # the birth year
        return None
    formatted = bool(m.group(1))
    if luhn_ok(re.sub(r"\D", "", m.group(0))):
        if formatted:
            return 0.97
        return None if _ID_LABEL_RE.search(_line_before(text, m.start())) else 0.9
    if formatted:
        return 0.6
    return 0.5 if _EMIRATES_ID_LABEL_RE.search(_line_before(text, m.start())) else None


# ---- IBAN ---------------------------------------------------------------

# ISO 13616 registry: country to total length. A wrong length is not an IBAN
# whatever its checksum says.
_IBAN_LENGTHS: dict[str, int] = {
    "AD": 24, "AE": 23, "AL": 28, "AT": 20, "AZ": 28, "BA": 20, "BE": 16,
    "BG": 22, "BH": 22, "BI": 27, "BR": 29, "BY": 28, "CH": 21, "CR": 22,
    "CY": 28, "CZ": 24, "DE": 22, "DJ": 27, "DK": 18, "DO": 28, "EE": 20,
    "EG": 29, "ES": 24, "FI": 18, "FK": 18, "FO": 18, "FR": 27, "GB": 22,
    "GE": 22, "GI": 23, "GL": 18, "GR": 27, "GT": 28, "HN": 28, "HR": 21,
    "HU": 28, "IE": 22, "IL": 23, "IQ": 23, "IS": 26, "IT": 27, "JO": 30,
    "KW": 30, "KZ": 20, "LB": 28, "LC": 32, "LI": 21, "LT": 20, "LU": 20,
    "LV": 21, "LY": 25, "MC": 27, "MD": 24, "ME": 22, "MK": 19, "MN": 20,
    "MR": 27, "MT": 31, "MU": 30, "NI": 28, "NL": 18, "NO": 15, "OM": 23,
    "PK": 24, "PL": 28, "PS": 29, "PT": 25, "QA": 29, "RO": 24, "RS": 22,
    "RU": 33, "SA": 24, "SC": 31, "SD": 18, "SE": 24, "SI": 19, "SK": 24,
    "SM": 27, "SO": 23, "ST": 25, "SV": 28, "TL": 23, "TN": 24, "TR": 26,
    "UA": 29, "VA": 22, "VG": 24, "XK": 20, "YE": 30,
}
_IBAN_MIN, _IBAN_MAX = 15, 34
_IBAN_LABEL_SCAN = 2 * _IBAN_MAX + 1  # the longest IBAN, a separator after each character

_IBAN_START_RE = re.compile(r"(?<![A-Za-z0-9])([A-Za-z]{2})(\d{2})")
_IBAN_LABEL_RE = re.compile(
    r"(?:\bI\.?B\.?A\.?N\b\.?|الآيبان|آيبان|الايبان|ايبان)"
    r"\s*(?:no\.?|number|#)?[ \t]*[:#.\-]*[ \t]*\n?[ \t]*",
    re.IGNORECASE,
)
_ALNUM_RUN_RE = re.compile(r"[A-Za-z0-9]+")


def iban_checksum_ok(iban: str) -> bool:
    """ISO 7064 mod-97-10 over the rearranged IBAN."""
    compact = re.sub(r"[\s-]", "", iban).upper()
    try:
        numeric = "".join(str(int(c, 36)) for c in compact[4:] + compact[:4])
    except ValueError:
        return False
    return bool(numeric) and int(numeric) % 97 == 1


def _is_ascii_alnum(ch: str) -> bool:
    return ch.isascii() and ch.isalnum()


def _iban_end(text: str, m: re.Match[str]) -> int | None:
    """Reads the characters the registered length says this IBAN has, across
    single spaces or hyphens, and stops there: the next word on the line is
    not part of it. None unless that is exactly a valid IBAN."""
    length = _IBAN_LENGTHS.get(m.group(1).upper())
    if length is None:
        return None
    chars = list(m.group(0))
    i = m.end()
    while len(chars) < length and i < len(text):
        ch = text[i]
        if _is_ascii_alnum(ch):
            chars.append(ch)
            i += 1
        elif ch in " -" and i + 1 < len(text) and _is_ascii_alnum(text[i + 1]):
            i += 1
        else:
            break
    if len(chars) != length or (i < len(text) and _is_ascii_alnum(text[i])):
        return None
    return i if iban_checksum_ok("".join(chars)) else None


def _labelled_iban_span(text: str, m: re.Match[str]) -> tuple[int, int] | None:
    """The value after an IBAN label, when it is IBAN-sized and mostly a
    number. Words stop it, so "IBAN: see attached" is nothing."""
    # Bounded: unbounded, one line of nothing but labels is quadratic.
    limit = m.end() + _IBAN_LABEL_SCAN
    line_end = text.find("\n", m.end(), limit)
    rest = text[m.end():line_end if line_end >= 0 else limit]
    compact = ""
    first = last = None
    for tok in _ALNUM_RUN_RE.finditer(rest):
        if last is not None and rest[last:tok.start()] not in (" ", "-"):
            break
        if not any(c.isdigit() for c in tok.group()):
            break
        compact += tok.group()
        first = tok.start() if first is None else first
        last = tok.end()
    if first is None or last is None or not _IBAN_MIN <= len(compact) <= _IBAN_MAX:
        return None
    if sum(c.isdigit() for c in compact) < 8:
        return None
    return m.end() + first, m.end() + last


# ---- UAE TRN ------------------------------------------------------------

_TRN_LABELLED_RE = re.compile(
    r"(?:\bT\.?R\.?N\b\.?"
    r"|\btax\s+reg(?:istration|\.)?"
    r"|\bVAT\s+(?:reg(?:istration|\.)?\s*)?(?:no\b\.?|number|#|trn)"
    r"|الرقم\s+الضريبي|رقم\s+التسجيل\s+الضريبي"
    r"|رقم\s+التعريف\s+الضريبي|الرقم\s+التعريفي\s+الضريبي)"
    r"\s*(?:no\b\.?|number|#)?\s*[:#.\-]*\s*"
    r"(\d(?:[ \-]?\d){7,20})(?!\w)",
    re.IGNORECASE,
)
_TRN_SHAPE_RE = re.compile(r"(?<![\w\-/.#])100\d{12}(?![\w\-/])")


def _digit_count(s: str) -> int:
    return sum(c.isdigit() for c in s)


# ---- phone --------------------------------------------------------------

_CALLING_CODES = frozenset((
    "1 7 20 27 30 31 32 33 34 36 39 40 41 43 44 45 46 47 48 49 51 52 53 54 55 "
    "56 57 58 60 61 62 63 64 65 66 81 82 84 86 90 91 92 93 94 95 98 "
    "211 212 213 216 218 220 221 222 223 224 225 226 227 228 229 "
    "230 231 232 233 234 235 236 237 238 239 240 241 242 243 244 245 246 247 "
    "248 249 250 251 252 253 254 255 256 257 258 260 261 262 263 264 265 266 "
    "267 268 269 290 291 297 298 299 350 351 352 353 354 355 356 357 358 359 "
    "370 371 372 373 374 375 376 377 378 380 381 382 383 385 386 387 389 "
    "420 421 423 500 501 502 503 504 505 506 507 508 509 590 591 592 593 594 "
    "595 596 597 598 599 670 672 673 674 675 676 677 678 679 680 681 682 683 "
    "685 686 687 688 689 690 691 692 850 852 853 855 856 880 886 "
    "960 961 962 963 964 965 966 967 968 970 971 972 973 974 975 976 977 "
    "992 993 994 995 996 998"
).split())

# Digits and the separators phone numbers use, never a newline: a table
# column reads as "555\n123\n4567" and that is not a number. Glued to a word,
# a hyphen, a slash or a decimal point it is part of an identifier or amount.
_PHONE_CANDIDATE_RE = re.compile(
    r"(?<![\w+\-/])(?<!\d\.)(?<!\d,)"
    r"\+?\(?\d[\d \t.\-()]{4,28}\d"
    r"(?![\w\-/]|[.,]\d)"
)
_NANP_PUNCTUATED_RE = re.compile(r"\(\d{3}\)[ .\-]?\d{3}[ .\-]?\d{4}|\d{3}[.\-]\d{3}[.\-]\d{4}")
_UAE_NATIONAL_RE = re.compile(r"5[024568]\d{7}|[234679]\d{7}|800\d{2,9}|600\d{6}")
_UAE_LOCAL_MOBILE_RE = re.compile(r"05[024568]\d{7}")
_UAE_LOCAL_LANDLINE_RE = re.compile(r"0[234679]\d{7}")
_UAE_SHORT_TOLL_FREE_RE = re.compile(r"800\d{2,3}")


def _calling_code(number: str) -> str | None:
    for size in (1, 2, 3):
        if number[:size] in _CALLING_CODES:
            return number[:size]
    return None


def _international_confidence(national: str, *, explicit_plus: bool, labelled: bool) -> float | None:
    code = _calling_code(national)
    if code is None:
        return None
    rest = national[len(code):]
    if code == "971":
        # "+971 050 ..." keeps the trunk zero; people do write it that way.
        return 0.95 if _UAE_NATIONAL_RE.fullmatch(rest.removeprefix("0")) else None
    if not (explicit_plus or labelled):
        return None  # a zero-padded id looks exactly like 00 + a country
    if code == "1":
        return 0.9 if len(rest) == 10 and rest[0] in "23456789" else None
    return 0.9 if 8 <= len(national) <= 15 else None


def _phone_confidence(text: str, start: int, raw: str) -> float | None:
    digits = re.sub(r"\D", "", raw)
    if len(digits) > 15:
        return None
    before = _line_before(text, start)
    labelled = bool(_PHONE_LABEL_RE.search(before))
    if len(digits) < 7 and not (labelled and _UAE_SHORT_TOLL_FREE_RE.fullmatch(digits)):
        return None
    looks_like_an_id = not labelled and bool(_ID_LABEL_RE.search(before))

    if raw.startswith(("+", "(+")):
        return _international_confidence(digits, explicit_plus=True, labelled=labelled)
    if looks_like_an_id and not (digits != raw and _UAE_LOCAL_MOBILE_RE.fullmatch(digits)
                                 and _PERSON_LABEL_RE.search(before)):
        return None
    if digits.startswith("00"):
        return _international_confidence(digits[2:], explicit_plus=False, labelled=labelled)
    if _UAE_LOCAL_MOBILE_RE.fullmatch(digits):
        return 0.9
    if _UAE_LOCAL_LANDLINE_RE.fullmatch(digits) and (labelled or digits != raw):
        return 0.85
    if (len(digits) == 10 and digits[0] in "23456789"
            and _NANP_PUNCTUATED_RE.fullmatch(raw)):
        return 0.8
    return 0.8 if labelled else None


def _phone_detections(text: str, source: str, claimed: list[tuple[int, int]]) -> list[Detection]:
    out: list[Detection] = []
    for m in _PHONE_CANDIDATE_RE.finditer(text):
        conf = _phone_confidence(text, m.start(), m.group())
        if conf is not None:
            parts = [(m.start(), m.end(), conf)]
        else:
            # Two numbers on a line, or a number then a table cell, run
            # together into one candidate. Judge each on its own.
            parts = []
            for p in re.finditer(r"\S+", m.group()):
                s, e = m.start() + p.start(), m.start() + p.end()
                part_conf = _phone_confidence(text, s, p.group())
                if part_conf is not None:
                    parts.append((s, e, part_conf))
        for s, e, c in parts:
            if not _overlaps(s, e, claimed):
                claimed.append((s, e))
                out.append(Detection("phone", source[s:e], s, e, c))
    return out


# ---- entry point --------------------------------------------------------

def detect_pii(source: str) -> list[Detection]:
    """Every validated detection in `source`, in document order. The most
    specific format claims a span first, so the digits of an Emirates ID or
    an IBAN can never come back as a phone number as well."""
    if not source:
        return []
    text = normalise(source)
    claimed: list[tuple[int, int]] = []
    out: list[Detection] = []

    def keep(entity_type: str, start: int, end: int, confidence: float) -> None:
        if not _overlaps(start, end, claimed):
            claimed.append((start, end))
            out.append(Detection(entity_type, source[start:end], start, end, confidence))

    for m in _EMIRATES_ID_RE.finditer(text):
        conf = _emirates_id_confidence(text, m)
        if conf is not None:
            keep("emirates_id", m.start(), m.end(), conf)

    for m in _IBAN_START_RE.finditer(text):
        end = _iban_end(text, m)
        if end is not None:
            keep("iban", m.start(), end, 0.99)
    for m in _IBAN_LABEL_RE.finditer(text):
        span = _labelled_iban_span(text, m)
        if span is not None:
            keep("iban", span[0], span[1], 0.5)

    for m in _TRN_LABELLED_RE.finditer(text):
        # Greedy over spaces, so a following number can run into the value.
        start = m.start(1)
        value = m.group(1).split()[0]
        if _digit_count(value) < 12:
            value = m.group(1)
        digits = _digit_count(value)
        if digits == 15:
            keep("trn", start, start + len(value), 0.95)
        elif 12 <= digits <= 17:
            keep("trn", start, start + len(value), 0.5)
    for m in _TRN_SHAPE_RE.finditer(text):
        if not _ID_LABEL_RE.search(_line_before(text, m.start())):
            keep("trn", m.start(), m.end(), 0.75)

    out.extend(_phone_detections(text, source, claimed))
    return sorted(out, key=lambda d: d.start)
