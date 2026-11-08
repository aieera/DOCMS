"""Validated PII detectors (QA2): phone, IBAN, UAE TRN, Emirates ID.

Every positive is paired with lookalikes that must not match. The
detectors are pure, so nothing is stubbed.
"""
from __future__ import annotations

import pytest

from app.pii_detectors import detect_pii, iban_checksum_ok

# The tester's quote, Quote_Q-20260606-4C32B.pdf, exactly as stored in
# ocr_results. Its IBAN and TRN are placeholders: the IBAN is not an IBAN
# (21 characters, letters where the check digits go) and the TRN has 14
# digits. A document that labels them as such must still be flagged.
TESTER_QUOTE = (
    "ARTIFLEX INFORMATION\nTECHNOLOGY LLC\naccounts@artiflexit.com\n"
    "+971558086462\n603 Dubai National Insurance Building\nPortsaeed\n"
    "Deira Dubai 00000 United Arab Emirates\nTRN  12345678901234\nQUOTES\n"
    "Q U O T E S   N O\nN/A\nD AT E\n14 Jun 2026\nCUSTOMER BILLING ADDRESS\n"
    "Arabian Construction Company LLC\nITEM\nQTY\nRATE\nDISCOUNT TAX %\n"
    "TAX AMT\nTOTAL\nk120\n1\n30.00\n0.00\n5.00%\n1.50\n31.50\nSUBTOTAL\n"
    "AED 30.00\nTAX\nAED 1.50\nTO TA L\nAED 31.50\nB A N K  D E TA I L S\n"
    "BANK  ADCB\nIBAN  ae6t82786847927r79279\n"
    "A U T H O R I Z E D  S I G N AT U R E\nThank you for your business"
)


def found(text: str, entity_type: str) -> list[tuple[str, float]]:
    return [(text[d.start:d.end], d.confidence)
            for d in detect_pii(text) if d.entity_type == entity_type]


def values(text: str, entity_type: str) -> list[str]:
    return [v for v, _ in found(text, entity_type)]


# ---- the tester's document ----------------------------------------------

def test_tester_quote_phone_is_found_with_high_confidence():
    assert found(TESTER_QUOTE, "phone") == [("+971558086462", 0.95)]


def test_tester_quote_labelled_placeholder_iban_is_flagged_as_unverified():
    assert found(TESTER_QUOTE, "iban") == [("ae6t82786847927r79279", 0.5)]


def test_tester_quote_labelled_short_trn_is_flagged_as_unverified():
    assert found(TESTER_QUOTE, "trn") == [("12345678901234", 0.5)]


def test_tester_quote_has_no_other_detections():
    assert sorted(d.entity_type for d in detect_pii(TESTER_QUOTE)) == ["iban", "phone", "trn"]


# ---- phone --------------------------------------------------------------

@pytest.mark.parametrize("number", [
    "+971558086462",
    "+971 55 808 6462",
    "+971-55-808-6462",
    "+971 4 123 4567",
    "+971 2 123 4567",
    "00971501234567",
    "00 971 50 123 4567",
    "0501234567",
    "050-123-4567",
    "050 123 4567",
    "058 123 4567",
])
def test_uae_phone_detected(number):
    assert values(f"Reach us on {number} today.", "phone") == [number]


@pytest.mark.parametrize("number", ["04-123-4567", "04 123 4567", "(04) 123 4567"])
def test_uae_landline_needs_its_separators(number):
    assert values(f"Office {number}.", "phone") == [number]


@pytest.mark.parametrize("number", [
    "+1 212 555 0100",
    "+44 20 7946 0958",
    "+966 50 123 4567",
    "+91 98765 43210",
    "+20 10 1234 5678",
])
def test_international_phone_detected(number):
    assert values(f"Call {number} now", "phone") == [number]


@pytest.mark.parametrize("number", ["(555) 123-4567", "555-123-4567", "212.555.0100"])
def test_north_american_phone_detected_when_formatted(number):
    assert values(f"Call {number} now", "phone") == [number]


@pytest.mark.parametrize("line", [
    "Tel: 041234567",
    "Phone: 1234567",
    "Mobile # 5551234567",
    "WhatsApp 971558086462",
    "Fax. 26123456",
])
def test_a_phone_label_admits_an_unformatted_number(line):
    assert len(values(line, "phone")) == 1


def test_phone_label_on_the_line_above_does_not_rescue_a_number():
    assert values("Phone\nOrder 1234567", "phone") == []


@pytest.mark.parametrize("number", [
    "٠٥٠١٢٣٤٥٦٧",       # ٠٥٠١٢٣٤٥٦٧
    "+٩٧١٥٠١٢٣٤٥٦٧",  # +٩٧١٥٠١٢٣٤٥٦٧
    "۰۵۰۱۲۳۴۵۶۷",       # extended forms
])
def test_arabic_indic_digits_detected_and_value_keeps_the_source_text(number):
    text = f"رقم الجوال {number} شكرا"
    assert values(text, "phone") == [number]


def test_arabic_phone_label_admits_an_unformatted_number():
    assert len(values("هاتف: ٠٤١٢٣٤٥٦٧", "phone")) == 1


@pytest.mark.parametrize("text", [
    "Order 1234567890 shipped.",
    "Order No: 0501234567",
    "Invoice #055-123-4567",
    "Invoice INV-2026-000123",
    "Quote Q-20260606-4C32B",
    "PO 9715580864",
    "Ref 971558086462",
    "Date 2026-06-14",
    "Issued 14/06/2026",
    "Total AED 1,234,567.89",
    "Reading 1234567.50",
    "Part 123-456-7890",
    "Serial 5551234567",
    "+000123456789",
    "+971 12 345",
    "Card 4111 1111 1111 1111",
    "Lines\n555\n123\n4567",
])
def test_phone_lookalikes_do_not_match(text):
    assert values(text, "phone") == []


@pytest.mark.parametrize("line", [
    "Customer: 050 123 4567",
    "Client 050-123-4567",
    "Customer 055 123 4567",
    "Member: 056.123.4567",
])
def test_a_formatted_mobile_beside_a_person_label_is_a_phone(line):
    assert len(values(line, "phone")) == 1


# A label that names the record, or a number with nothing of a phone's format,
# stays an identifier.
@pytest.mark.parametrize("line", [
    "Customer: 0501234567",
    "Customer No: 050 123 4567",
    "Customer ID: 050 123 4567",
    "Customer #050 123 4567",
    "Order 050 123 4567",
    "Invoice 050 123 4567",
    "Account: 050 123 4567",
    "Customer: 123 456 7890",
])
def test_an_identifier_stays_an_identifier(line):
    assert values(line, "phone") == []


@pytest.mark.parametrize("line", ["Tel: 800 123", "Toll free call 800 4232", "هاتف: 800 123"])
def test_a_labelled_toll_free_number_is_a_phone(line):
    assert len(values(line, "phone")) == 1


@pytest.mark.parametrize("line", ["800 123", "Order 800 123", "Tel: 700 123"])
def test_six_digits_need_a_phone_label_and_the_toll_free_prefix(line):
    assert values(line, "phone") == []


def test_a_labelled_600_number_is_a_phone():
    assert values("Tel: 600 522 222", "phone") == ["600 522 222"]


# Left unlabelled on purpose: 600 522 222 reads the same as a row of three
# table cells, which is exactly the false positive this module exists to avoid.
def test_an_unlabelled_600_number_is_not_guessed():
    assert values("600 522 222", "phone") == []


def test_two_numbers_on_one_line_are_two_phones():
    assert values("Mob 0501234567 0509876543", "phone") == ["0501234567", "0509876543"]


# ---- IBAN ---------------------------------------------------------------

@pytest.mark.parametrize("iban", [
    "AE070331234567890123456",
    "AE07 0331 2345 6789 0123 456",
    "AE07-0331-2345-6789-0123-456",
    "ae070331234567890123456",
    "GB82 WEST 1234 5698 7654 32",
    "DE89 3704 0044 0532 0130 00",
    "SA0380000000608010167519",
    "QA58DOHB00001234567890ABCDEFG",
    "KW81CBKU0000000000001234560101",
    "NO9386011117947",
])
def test_valid_iban_detected_with_checksum_confidence(iban):
    assert found(f"Pay to {iban} please", "iban") == [(iban, 0.99)]


def test_iban_stops_at_its_registered_length():
    assert values("AE07 0331 2345 6789 0123 456 SWIFT ABCDAEAD", "iban") == [
        "AE07 0331 2345 6789 0123 456",
    ]


@pytest.mark.parametrize("candidate", [
    "AE070331234567890123457",     # one digit off: checksum fails
    "AE07033123456789012345",      # 22 characters, UAE is 23
    "AE0703312345678901234567",    # 24 characters
    "ZZ070331234567890123456",     # no such country
    "INV20260606123456789012",     # invoice id shaped like one
    "PO12345678901234567890",
    "QT1234567890123456789012",
])
def test_unlabelled_iban_lookalikes_do_not_match(candidate):
    assert values(f"Reference {candidate} attached", "iban") == []


def test_labelled_value_that_fails_the_checksum_is_flagged_as_unverified():
    # OCR misreads one character and the checksum fails, but the document
    # says this is an IBAN: bank details, however dirty the scan.
    assert found("IBAN: AE070331234567890123457", "iban") == [
        ("AE070331234567890123457", 0.5),
    ]


def test_valid_iban_after_its_label_is_not_reported_twice():
    assert found("IBAN: AE07 0331 2345 6789 0123 456", "iban") == [
        ("AE07 0331 2345 6789 0123 456", 0.99),
    ]


@pytest.mark.parametrize("text", [
    "IBAN: see the attached sheet for details",
    "IBAN: 12345",
    "IBAN",
])
def test_iban_label_without_an_iban_sized_value_is_nothing(text):
    assert values(text, "iban") == []


def test_iban_checksum():
    assert iban_checksum_ok("GB82WEST12345698765432") is True
    assert iban_checksum_ok("GB82WEST12345698765433") is False


# ---- UAE TRN ------------------------------------------------------------

@pytest.mark.parametrize("line", [
    "TRN 100123456700003",
    "TRN: 100123456700003",
    "TRN No. 100123456700003",
    "TRN\n100123456700003",
    "Tax Registration Number: 100123456700003",
    "Tax Reg. No 100123456700003",
    "VAT Registration No: 100123456700003",
    "VAT No: 100123456700003",
    "الرقم الضريبي: 100123456700003",
    "رقم التسجيل الضريبي 100123456700003",
])
def test_labelled_trn_detected(line):
    assert found(line, "trn") == [("100123456700003", 0.95)]


def test_labelled_trn_in_arabic_indic_digits():
    digits = "١٠٠١٢٣٤٥٦٧٠٠٠٠٣"
    assert found(f"الرقم الضريبي: {digits}", "trn") == [(digits, 0.95)]


def test_labelled_trn_need_not_start_with_100():
    assert found("TRN 200123456700003", "trn") == [("200123456700003", 0.95)]


def test_unlabelled_trn_shape_detected_with_lower_confidence():
    assert found("Supplier 100123456700003 Dubai", "trn") == [("100123456700003", 0.75)]


@pytest.mark.parametrize("text", [
    "Order 100123456700003",
    "Invoice No: 100123456700003",
    "Ref 100123456700003",
    "Tracking #100123456700003",
    "Supplier 200123456700003 Dubai",     # 15 digits, no label, wrong prefix
    "Supplier 10012345670000 Dubai",      # 14 digits
    "Supplier 1001234567000034 Dubai",    # 16 digits
    "INV-100123456700003",
    "Q100123456700003",
])
def test_trn_lookalikes_do_not_match(text):
    assert values(text, "trn") == []


def test_trn_label_with_a_wrong_length_number_is_flagged_as_unverified():
    assert found("TRN 12345678901234", "trn") == [("12345678901234", 0.5)]


def test_trn_label_with_a_short_number_is_nothing():
    assert values("TRN 1234", "trn") == []


# ---- Emirates ID --------------------------------------------------------

@pytest.mark.parametrize("eid", ["784-1990-1234567-6", "784 1990 1234567 6"])
def test_formatted_emirates_id_with_valid_check_digit(eid):
    assert found(f"Holder {eid} expires", "emirates_id") == [(eid, 0.97)]


def test_unformatted_emirates_id_with_valid_check_digit():
    assert found("Holder 784199012345676 expires", "emirates_id") == [("784199012345676", 0.9)]


def test_formatted_emirates_id_with_a_bad_check_digit_is_flagged_as_unverified():
    # The format alone is distinctive enough to surface for review.
    assert found("Holder 784-1990-1234567-1 expires", "emirates_id") == [
        ("784-1990-1234567-1", 0.6),
    ]


def test_labelled_unformatted_emirates_id_with_a_bad_check_digit():
    assert found("Emirates ID: 784199012345671", "emirates_id") == [("784199012345671", 0.5)]


def test_emirates_id_in_arabic_indic_digits():
    eid = "٧٨٤-١٩٩٠-١٢٣٤٥٦٧-٦"
    assert found(f"رقم الهوية {eid}", "emirates_id") == [(eid, 0.97)]


@pytest.mark.parametrize("text", [
    "Holder 784199012345671 expires",     # unformatted, no label, bad check digit
    "Holder 785-1990-1234567-6 expires",  # not 784
    "Holder 784-0000-1234567-6 expires",  # no such birth year
    "Holder 784-3000-1234567-6 expires",
    "Holder 784-1990-123456-6 expires",   # six-digit serial
    "Order 784199012345676",              # valid shape, but an order number
    "SKU-784-1990-1234567-6",
])
def test_emirates_id_lookalikes_do_not_match(text):
    assert values(text, "emirates_id") == []


# ---- general ------------------------------------------------------------

def test_offsets_slice_back_to_the_value_with_mixed_scripts_before_it():
    text = "‏٣ شارع +971501234567"
    detections = detect_pii(text)
    assert [text[d.start:d.end] for d in detections] == ["+971501234567"]


def test_empty_text():
    assert detect_pii("") == []


def test_a_detection_never_overlaps_another():
    text = "Holder 784-1990-1234567-6, IBAN AE070331234567890123456, TRN 100123456700003"
    spans = sorted((d.start, d.end) for d in detect_pii(text))
    assert len(spans) == 3
    assert all(a[1] <= b[0] for a, b in zip(spans, spans[1:]))
