"""What spaCy and the LLM propose has to pass these before it is stored
(QA2): a date parses to a real date, and a name is not a column heading, a
currency code or a stray fragment of OCR."""
from __future__ import annotations

from datetime import date

import pytest

from app.ner_validators import is_plausible_name, parse_date, validated


# ---- dates --------------------------------------------------------------

@pytest.mark.parametrize("value, expected", [
    ("14 Jun 2026", date(2026, 6, 14)),
    ("14 June 2026", date(2026, 6, 14)),
    ("14-Jun-2026", date(2026, 6, 14)),
    ("June 14, 2026", date(2026, 6, 14)),
    ("Jun. 14 2026", date(2026, 6, 14)),
    ("14th June 2026", date(2026, 6, 14)),
    ("the 1st day of January, 2025", date(2025, 1, 1)),
    ("January 2025", date(2025, 1, 1)),
    ("2026-06-14", date(2026, 6, 14)),
    ("2026/06/14", date(2026, 6, 14)),
    ("14/06/2026", date(2026, 6, 14)),
    ("14.06.2026", date(2026, 6, 14)),
    ("12/31/2026", date(2026, 12, 31)),
    ("14/06/26", date(2026, 6, 14)),
    ("٢٠٢٦-٠٦-١٤", date(2026, 6, 14)),
    # With the day of the week.
    ("Monday, 15 January 2024", date(2024, 1, 15)),
    ("Mon, 15 Jan 2024", date(2024, 1, 15)),
    ("Tuesday January 16, 2024", date(2024, 1, 16)),
    ("الاثنين 15 يناير 2024", date(2024, 1, 15)),
    # Month first with separators.
    ("Jan-15-2024", date(2024, 1, 15)),
    ("Jan/15/2024", date(2024, 1, 15)),
    # With a time.
    ("2024-01-15T10:00:00", date(2024, 1, 15)),
    ("2024-01-15T10:00:00Z", date(2024, 1, 15)),
    ("2024-01-15T10:00:00.123+04:00", date(2024, 1, 15)),
    ("2024-01-15 10:00", date(2024, 1, 15)),
    ("15 January 2024 10:30 pm", date(2024, 1, 15)),
    # Arabic months, as the Gulf and Egypt write them.
    ("15 يناير 2024", date(2024, 1, 15)),
    ("١٥ يناير ٢٠٢٤", date(2024, 1, 15)),
    ("1 فبراير 2024", date(2024, 2, 1)),
    ("3 مارس 2024", date(2024, 3, 3)),
    ("4 أبريل 2024", date(2024, 4, 4)),
    ("4 ابريل 2024", date(2024, 4, 4)),
    ("5 مايو 2024", date(2024, 5, 5)),
    ("6 يونيو 2024", date(2024, 6, 6)),
    ("7 يوليو 2024", date(2024, 7, 7)),
    ("8 أغسطس 2024", date(2024, 8, 8)),
    ("8 اغسطس 2024", date(2024, 8, 8)),
    ("9 سبتمبر 2024", date(2024, 9, 9)),
    ("10 أكتوبر 2024", date(2024, 10, 10)),
    ("10 اكتوبر 2024", date(2024, 10, 10)),
    ("11 نوفمبر 2024", date(2024, 11, 11)),
    ("12 ديسمبر 2024", date(2024, 12, 12)),
    ("يناير 2024", date(2024, 1, 1)),
    ("15 يناير 2024م", date(2024, 1, 15)),
    ("الجمعة، 15 مارس 2024", date(2024, 3, 15)),
    # And the Levantine names, two of them two words long.
    ("15 شباط 2024", date(2024, 2, 15)),
    ("15 آذار 2024", date(2024, 3, 15)),
    ("15 كانون الثاني 2024", date(2024, 1, 15)),
    ("15 تشرين الأول 2024", date(2024, 10, 15)),
])
def test_real_dates_parse(value, expected):
    assert parse_date(value) == expected


# The year is unknown, so only the day and month mean anything.
@pytest.mark.parametrize("value, month, day", [
    ("January 15", 1, 15),
    ("Jan 15", 1, 15),
    ("January 15th", 1, 15),
    ("15 January", 1, 15),
    ("14 June", 6, 14),
    ("Monday, January 15", 1, 15),
    ("15 يناير", 1, 15),
    ("February 29", 2, 29),
])
def test_a_date_with_no_year_is_still_a_date(value, month, day):
    parsed = parse_date(value)
    assert parsed is not None
    assert (parsed.month, parsed.day) == (month, day)


@pytest.mark.parametrize("value", [
    "00000",              # the tester's postcode
    "12345678901234",     # the tester's TRN
    "20260606",           # a bare run of digits is an id until proven otherwise
    "2026",
    "today",
    "30 days",
    "next year",
    "the first quarter",
    "annual",
    "June",
    "Monday",
    "يناير",
    "February 30",
    "99 January",
    "15 الثاني 2024",
    "12:30",
    "00/00/0000",
    "31/02/2026",
    "32 Jan 2026",
    "14 Foo 2026",
    "13/13/2026",
    "14/06/1492",
    "",
])
def test_things_that_are_not_dates_do_not_parse(value):
    assert parse_date(value) is None


# ---- names --------------------------------------------------------------

@pytest.mark.parametrize("value", [
    # Reported by the tester.
    "AED", "TAX", "SUBTOTAL", "TRN", "BANK", "IBAN", "k120", "TA L",
    "CUSTOMER BILLING ADDRESS",
    # Currency codes.
    "USD", "EUR", "SAR", "BOB", "RON",
    # Table columns.
    "ITEM", "QTY", "RATE", "DISCOUNT", "DISCOUNT TAX", "TAX AMT", "TOTAL",
    "Unit Price", "Grand Total", "Description", "Amount",
    # Document labels.
    "Invoice", "Tax Invoice", "QUOTES", "Bill To", "Ship To", "Purchase Order",
    "BILL", "BILL TO",
    "Payment Terms", "Bank Details", "Authorized Signature", "N/A",
    # A legal suffix on its own line.
    "LLC", "Ltd",
    # Letter-spaced OCR, codes, and things with no letters.
    "Q U O T E S", "B A N K", "A1234", "SKU-1", "123", "5.00", "",
])
def test_labels_and_noise_are_not_names(value):
    assert is_plausible_name(value) is False


@pytest.mark.parametrize("value", [
    "ADCB",
    "Emirates NBD",
    "Arabian Construction Company",
    "Dubai National Insurance Building",
    "Bank of Dubai",
    "National Bank of Fujairah",
    "Federal Tax Authority",
    "Tax Consultants LLC",
    "Total Energies",
    "HP",
    "3M",
    "G4S",
    "Alice Johnson",
    "شركة الإمارات",
    # A name that is also a code or a label, written as a name.
    "Bob", "Ron", "Bill", "Bill Gates", "Bob Smith",
    # Short names: two letters is no sign of OCR spelling out a heading.
    "Li Na", "Wu Li", "HP Co",
])
def test_real_names_pass(value):
    assert is_plausible_name(value) is True


# ---- validated(): what the NER pass applies -----------------------------

def ent(entity_type, value, start=100):
    return {
        "entity_type": entity_type, "entity_value": value,
        "start_offset": start, "end_offset": start + len(value),
        "confidence": None, "is_pii": False, "source": "spacy",
    }


def test_invalid_date_is_dropped():
    assert validated(ent("effective_date", "00000")) == []


def test_valid_date_is_kept_unchanged():
    e = ent("effective_date", "14 Jun 2026")
    assert validated(e) == [e]


def test_label_is_dropped():
    assert validated(ent("party_name", "SUBTOTAL")) == []


def test_a_span_across_a_label_keeps_only_the_name_and_its_true_offsets():
    text = "x" * 100 + "CUSTOMER BILLING ADDRESS\nArabian Construction Company"
    out = validated(ent("party_name", text[100:]))
    assert [e["entity_value"] for e in out] == ["Arabian Construction Company"]
    assert text[out[0]["start_offset"]:out[0]["end_offset"]] == "Arabian Construction Company"


def test_a_span_across_a_suffix_line_keeps_the_name():
    out = validated(ent("party_name", "Dubai Holding\nLLC"))
    assert [e["entity_value"] for e in out] == ["Dubai Holding"]


def test_two_real_names_on_two_lines_become_two_entities():
    out = validated(ent("party_name", "Emirates NBD\nAcme Corp"))
    assert [e["entity_value"] for e in out] == ["Emirates NBD", "Acme Corp"]


def test_person_names_are_held_to_the_same_rule():
    assert validated(ent("name", "SUBTOTAL")) == []
    assert len(validated(ent("name", "Alice Johnson"))) == 1


def test_jurisdiction_and_address_lose_labels_but_keep_their_lines():
    assert validated(ent("jurisdiction", "AED")) == []
    e = ent("address", "603 Tower Road\nDubai")
    assert validated(e) == [e]


@pytest.mark.parametrize("entity_type, value", [
    ("amount", "AED30.00"), ("percent", "5.00%"), ("governing_law", "AED"),
])
def test_other_types_pass_through(entity_type, value):
    e = ent(entity_type, value)
    assert validated(e) == [e]
