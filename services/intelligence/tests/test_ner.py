"""Regex + dedupe + LLM-validation tests for the NER pipeline (ADR 0078).
SpaCy + the actual LLM call are stubbed; we test the deterministic logic."""
from __future__ import annotations

from unittest import mock
import pytest

from app.tasks.ner import _regex_pass, _luhn_valid, _dedupe, _spacy_pass
from app.tasks.ner_llm import (
    NERConfig,
    _validate_and_realign,
    DEFAULT_NER_CONFIG,
)


# ---- regex matchers -----------------------------------------------------

def test_ssn_detected():
    ents = _regex_pass("SSN: 123-45-6789 is on file.")
    ssns = [e for e in ents if e["entity_type"] == "national_id"]
    assert len(ssns) == 1
    assert ssns[0]["entity_value"] == "123-45-6789"
    assert ssns[0]["is_pii"] is True
    assert ssns[0]["source"] == "regex"


def test_credit_card_luhn():
    assert _luhn_valid("4111111111111111") is True
    assert _luhn_valid("1234567890123456") is False


def test_credit_card_detected():
    ents = _regex_pass("Card: 4111-1111-1111-1111 please charge.")
    ccs = [e for e in ents if e["entity_type"] == "credit_card"]
    assert len(ccs) == 1


def test_email_detected():
    ents = _regex_pass("Contact alice@example.com for details.")
    emails = [e for e in ents if e["entity_type"] == "email"]
    assert len(emails) == 1
    assert emails[0]["entity_value"] == "alice@example.com"


def test_phone_detected():
    ents = _regex_pass("Call (555) 123-4567 now.")
    phones = [e for e in ents if e["entity_type"] == "phone"]
    assert len(phones) == 1


def test_dob_detected():
    ents = _regex_pass("Date of Birth: 01/15/1990 is in the record.")
    dobs = [e for e in ents if e["entity_type"] == "dob"]
    assert len(dobs) == 1


def test_no_false_positives_on_plain_text():
    ents = _regex_pass("The quick brown fox jumps over the lazy dog.")
    pii = [e for e in ents if e["is_pii"]]
    assert len(pii) == 0


# ---- medical NER per blueprint §6.6 deliverable #7 ---------------------

def test_synthetic_phi_medical_doc_detects_icd_cpt_and_pii():
    """The §6.6 acceptance test: a synthetic medical doc with PHI must
    surface ICD codes, CPT codes, and the standard PII set in one run."""
    doc = (
        "Patient: John Doe\n"
        "DOB: 03/14/1965\n"
        "SSN: 123-45-6789\n"
        "Email: jdoe@example.com\n"
        "Phone: (555) 867-5309\n"
        "\n"
        "Primary diagnosis: E11.9 (Type 2 diabetes mellitus without complications).\n"
        "Secondary: I10 (essential hypertension).\n"
        "Procedure performed (CPT 99213): office/outpatient visit.\n"
        "Additional service code 93000 — electrocardiogram.\n"
        "Charged: $245.00 USD to insurer.\n"
    )
    ents = _regex_pass(doc)
    by_type = {e["entity_type"]: e for e in ents}
    # PII tier
    assert "national_id" in by_type
    assert "email"       in by_type
    assert "phone"       in by_type
    assert "dob"         in by_type
    # Medical tier
    icd = [e for e in ents if e["entity_type"] == "icd_code"]
    assert {e["entity_value"] for e in icd} == {"E11.9", "I10"}
    cpt = [e for e in ents if e["entity_type"] == "cpt_code"]
    assert {e["entity_value"] for e in cpt} == {"99213", "93000"}
    # Financial tier
    amount = [e for e in ents if e["entity_type"] == "amount"]
    assert any("245" in e["entity_value"] for e in amount)


def test_cpt_filters_year_and_no_context():
    # 2024 should not be a CPT code; 12345 without context shouldn't either.
    ents = _regex_pass("In 2024 the model returned 12345 as the result.")
    cpt = [e for e in ents if e["entity_type"] == "cpt_code"]
    assert cpt == []


def test_icd10_excludes_u_prefix_and_alphanumeric_neighbors():
    # U codes are reserved; we should skip them.
    ents = _regex_pass("Code U07.1 was used previously; current is J45.909.")
    icd = {e["entity_value"] for e in ents if e["entity_type"] == "icd_code"}
    assert "U07.1" not in icd
    assert "J45.909" in icd


def test_amount_emits_currency_separately():
    ents = _regex_pass("Total: $1,234.56 due on receipt.")
    by_type = [e["entity_type"] for e in ents]
    assert "amount" in by_type
    assert "currency" in by_type


def test_iban_digits_that_pass_luhn_are_not_a_credit_card():
    # 0331234567890129 is Luhn-valid. As a card it won the offset collision
    # with the IBAN, and came back at critical risk from the compliance scan.
    ents = _regex_pass("Pay to AE87 0331 2345 6789 0129 000 by Friday")
    by_type = [e["entity_type"] for e in ents]
    assert "credit_card" not in by_type
    assert "iban" in by_type


def test_account_number_requires_context():
    # Bare 12345678 should NOT match without account context.
    plain = _regex_pass("Order 12345678 shipped today.")
    assert not [e for e in plain if e["entity_type"] == "account_number"]
    # With context it should.
    with_ctx = _regex_pass("Account #: 12345678 — please reference.")
    assert [e for e in with_ctx if e["entity_type"] == "account_number"]


def test_ein_tax_id_detected():
    ents = _regex_pass("EIN 12-3456789 on file.")
    tax = [e for e in ents if e["entity_type"] == "tax_id"]
    assert len(tax) == 1


# ---- dedupe -------------------------------------------------------------

def test_dedupe_regex_wins_over_llm_on_same_span():
    overlapping = [
        {"entity_type": "name", "entity_value": "alice@x.io",
         "start_offset": 8, "end_offset": 18, "confidence": 0.7,
         "is_pii": True, "source": "llm"},
        {"entity_type": "email", "entity_value": "alice@x.io",
         "start_offset": 8, "end_offset": 18, "confidence": 0.9,
         "is_pii": True, "source": "regex"},
    ]
    out = _dedupe(overlapping)
    assert len(out) == 1
    assert out[0]["source"] == "regex"
    assert out[0]["entity_type"] == "email"


def test_dedupe_keeps_disjoint_spans():
    items = [
        {"entity_type": "email", "entity_value": "a@b.io",
         "start_offset": 0, "end_offset": 6, "confidence": 0.9,
         "is_pii": True, "source": "regex"},
        {"entity_type": "phone", "entity_value": "555-1234",
         "start_offset": 10, "end_offset": 18, "confidence": 0.85,
         "is_pii": True, "source": "regex"},
    ]
    out = _dedupe(items)
    assert len(out) == 2


def test_dedupe_longer_span_wins_within_same_source():
    # Two regex hits, one nested inside the other — keep the longer.
    items = [
        {"entity_type": "amount", "entity_value": "$1,234.56",
         "start_offset": 0, "end_offset": 9, "confidence": 0.85,
         "is_pii": False, "source": "regex"},
        {"entity_type": "currency", "entity_value": "$",
         "start_offset": 0, "end_offset": 1, "confidence": 0.95,
         "is_pii": False, "source": "regex"},
    ]
    out = _dedupe(items)
    assert len(out) == 1
    assert out[0]["entity_type"] == "amount"


# ---- LLM offset validation ---------------------------------------------

def _cfg(**overrides) -> NERConfig:
    return NERConfig.from_dict({**DEFAULT_NER_CONFIG, **overrides, "llm_enabled": True})


def test_llm_validate_keeps_correct_offsets():
    text = "Governing law: New York. Effective date: 2026-04-19."
    raw = [
        {"type": "governing_law", "value": "New York",
         "char_start": 15, "char_end": 23, "confidence": 0.92},
    ]
    out = _validate_and_realign(raw, text, _cfg())
    assert len(out) == 1
    assert out[0]["entity_value"] == "New York"
    assert out[0]["source"] == "llm"


def test_llm_validate_falls_back_to_substring_on_bad_offsets():
    text = "Governing law: Delaware."
    raw = [
        {"type": "governing_law", "value": "Delaware",
         "char_start": 0, "char_end": 8, "confidence": 0.9},  # WRONG offsets
    ]
    out = _validate_and_realign(raw, text, _cfg())
    assert len(out) == 1
    assert out[0]["start_offset"] == text.find("Delaware")


def test_llm_validate_drops_hallucinated_value():
    raw = [
        {"type": "governing_law", "value": "Atlantis",
         "char_start": 0, "char_end": 8, "confidence": 0.9},
    ]
    out = _validate_and_realign(raw, "Governing law: New York.", _cfg())
    assert out == []


def test_llm_validate_drops_below_min_confidence():
    text = "Effective date: 2026-04-19."
    raw = [{"type": "effective_date", "value": "2026-04-19",
            "char_start": 16, "char_end": 26, "confidence": 0.4}]
    out = _validate_and_realign(raw, text, _cfg(llm_min_confidence=0.6))
    assert out == []


def test_llm_validate_drops_unwanted_type():
    text = "Charged: $245.00"
    raw = [{"type": "credit_card", "value": "$245.00",
            "char_start": 9, "char_end": 16, "confidence": 0.95}]
    # credit_card isn't in the LLM target list; should be dropped even
    # if regex would have caught it elsewhere.
    out = _validate_and_realign(raw, text, _cfg())
    assert out == []


# ---- spacy pass mapping (stub the underlying extractor) ---------------

def test_spacy_pass_maps_taxonomy():
    fake = [
        {"entity_type": "PERSON", "entity_value": "Alice",
         "start_offset": 0, "end_offset": 5, "confidence": 0.9, "is_pii": True},
        {"entity_type": "ORG", "entity_value": "Acme Corp",
         "start_offset": 10, "end_offset": 19, "confidence": 0.8, "is_pii": False},
        {"entity_type": "WEIRD_LABEL", "entity_value": "ignore me",
         "start_offset": 20, "end_offset": 29, "confidence": 0.5, "is_pii": False},
    ]
    with mock.patch("app.models.ner_model.extract_entities", return_value=fake):
        out = _spacy_pass("Alice from Acme Corp ignore me")
    types = sorted(e["entity_type"] for e in out)
    assert types == ["name", "party_name"]
    assert all(e["source"] == "spacy" for e in out)


# ---- LLM call (mocked litellm) -----------------------------------------

@pytest.mark.asyncio
async def test_extract_via_llm_disabled_returns_empty():
    from app.tasks.ner_llm import extract_via_llm
    cfg = NERConfig.from_dict({**DEFAULT_NER_CONFIG, "llm_enabled": False})
    out = await extract_via_llm("Some text with stuff.", cfg)
    assert out == []


@pytest.mark.asyncio
async def test_extract_via_llm_parses_and_validates():
    text = "Governing law shall be the State of Delaware."
    fake_resp = {
        "content": (
            '{"entities": [{"type": "governing_law", "value": "Delaware",'
            ' "char_start": 36, "char_end": 44, "confidence": 0.9}]}'
        ),
    }

    # M-19: the call goes through llm_gateway.completion.
    with mock.patch("app.llm_gateway.completion", return_value=fake_resp):
        from app.tasks.ner_llm import extract_via_llm
        out = await extract_via_llm(text, _cfg(), tenant_id="t1")

    assert len(out) == 1
    assert out[0]["entity_type"] == "governing_law"
    assert out[0]["entity_value"] == "Delaware"
    assert out[0]["source"] == "llm"


# ---- QA2: the tester's quote and the UAE formats ------------------------

def test_spacy_pass_reports_no_confidence_it_does_not_have():
    fake = [{"entity_type": "ORG", "entity_value": "Acme Corp",
             "start_offset": 0, "end_offset": 9, "is_pii": False}]
    with mock.patch("app.models.ner_model.extract_entities", return_value=fake):
        out = _spacy_pass("Acme Corp")
    assert [e["confidence"] for e in out] == [None]


def test_spacy_wrapper_does_not_invent_a_confidence():
    pytest.importorskip("spacy")
    from app.models.ner_model import extract_entities
    fake_doc = mock.Mock(ents=[mock.Mock(
        label_="ORG", text="Acme", start_char=0, end_char=4)])
    with mock.patch("app.models.ner_model._load", return_value=mock.Mock(return_value=fake_doc)):
        out = extract_entities("Acme")
    assert "confidence" not in out[0]


def test_spacy_pass_drops_noise_and_invalid_dates():
    fake = [
        {"entity_type": "ORG", "entity_value": "AED", "start_offset": 0, "end_offset": 3},
        {"entity_type": "DATE", "entity_value": "00000", "start_offset": 4, "end_offset": 9},
        {"entity_type": "ORG", "entity_value": "Acme Corp", "start_offset": 10, "end_offset": 19},
    ]
    with mock.patch("app.models.ner_model.extract_entities", return_value=fake):
        out = _spacy_pass("AED 00000 Acme Corp")
    assert [e["entity_value"] for e in out] == ["Acme Corp"]


def test_real_spacy_model_on_the_tester_quote():
    """The real model on the real text: the false positives the tester
    reported are gone and the real parties survive."""
    spacy = pytest.importorskip("spacy")
    if not spacy.util.is_package("en_core_web_sm"):
        pytest.skip("en_core_web_sm not installed")
    from app.models import ner_model
    from tests.test_pii_detectors import TESTER_QUOTE
    with mock.patch.object(ner_model, "_nlp", None):
        out = _spacy_pass(TESTER_QUOTE)
    parties = {e["entity_value"] for e in out if e["entity_type"] == "party_name"}
    assert parties >= {"Arabian Construction Company", "ADCB"}
    assert not parties & {"AED", "TAX", "SUBTOTAL", "TRN", "BANK", "IBAN", "k120", "TA L"}
    assert not any("\n" in p for p in parties)
    assert [e for e in out if e["entity_type"] == "effective_date"] == []
    assert {e["confidence"] for e in out} == {None}
    for e in out:
        assert TESTER_QUOTE[e["start_offset"]:e["end_offset"]] == e["entity_value"]


@pytest.mark.parametrize("text, entity_type, value, confidence", [
    ("Call +971558086462 today", "phone", "+971558086462", 0.95),
    ("Pay AE070331234567890123456 now", "iban", "AE070331234567890123456", 0.99),
    ("TRN 100123456700003", "trn", "100123456700003", 0.95),
    ("ID 784-1990-1234567-6", "emirates_id", "784-1990-1234567-6", 0.97),
])
def test_regex_pass_carries_the_validated_detectors(text, entity_type, value, confidence):
    hits = [e for e in _regex_pass(text) if e["entity_type"] == entity_type]
    assert len(hits) == 1
    assert hits[0]["entity_value"] == value
    assert hits[0]["confidence"] == confidence
    assert hits[0]["is_pii"] is True
    assert hits[0]["source"] == "regex"
    assert text[hits[0]["start_offset"]:hits[0]["end_offset"]] == value


def test_regex_pass_no_longer_reads_a_ten_digit_order_number_as_a_phone():
    assert [e for e in _regex_pass("Order 5551234567 shipped") if e["entity_type"] == "phone"] == []


def test_regex_pass_on_the_tester_quote():
    from tests.test_pii_detectors import TESTER_QUOTE
    by_type: dict[str, list] = {}
    for e in _regex_pass(TESTER_QUOTE):
        by_type.setdefault(e["entity_type"], []).append(e)
    assert [e["entity_value"] for e in by_type["phone"]] == ["+971558086462"]
    assert [e["entity_value"] for e in by_type["iban"]] == ["ae6t82786847927r79279"]
    assert [e["entity_value"] for e in by_type["trn"]] == ["12345678901234"]
    assert [e["entity_value"] for e in by_type["amount"]] == ["AED30.00", "AED1.50", "AED31.50"]
    assert {e["entity_value"] for e in by_type["currency"]} == {"AED"}


@pytest.mark.parametrize("text, expected", [
    ("Total SAR 1,200.00", "SAR1,200.00"),
    ("QAR 50", "QAR50"),
])
def test_gulf_currencies_are_amounts(text, expected):
    assert [e["entity_value"] for e in _regex_pass(text) if e["entity_type"] == "amount"] == [expected]


def test_currency_code_inside_a_word_is_not_a_currency():
    assert [e for e in _regex_pass("PAED 20 units") if e["entity_type"] == "amount"] == []


def test_regex_wins_the_span_over_spacys_guess():
    from app.tasks.ner import _dedupe as dedupe
    text = "TRN 100123456700003"
    spacy_guess = {"entity_type": "effective_date", "entity_value": "100123456700003",
                   "start_offset": 4, "end_offset": 19, "confidence": None,
                   "is_pii": False, "source": "spacy"}
    out = dedupe(_regex_pass(text) + [spacy_guess])
    assert [e["entity_type"] for e in out] == ["trn"]


@pytest.mark.asyncio
async def test_llm_entities_are_held_to_the_same_validators():
    from app.tasks import ner
    from app.tasks.ner_llm import NERConfig
    llm_hits = [
        {"entity_type": "party_name", "entity_value": "AED", "start_offset": 0,
         "end_offset": 3, "confidence": 0.8, "is_pii": False, "source": "llm"},
        {"entity_type": "party_name", "entity_value": "Acme Corp", "start_offset": 4,
         "end_offset": 13, "confidence": 0.8, "is_pii": False, "source": "llm"},
    ]
    with mock.patch.object(ner, "_spacy_pass", return_value=[]), \
         mock.patch.object(ner, "load_ner_config", new=mock.AsyncMock(
             return_value=NERConfig.from_dict({"llm_enabled": True}))), \
         mock.patch.object(ner, "extract_via_llm", new=mock.AsyncMock(return_value=llm_hits)):
        out = await ner._run_async(
            tenant_id="t", document_id="d", version_id="v", text="AED Acme Corp")
    assert [(e["entity_value"], e["confidence"]) for e in out] == [("Acme Corp", 0.8)]
