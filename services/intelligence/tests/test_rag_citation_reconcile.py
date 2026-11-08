"""QA finding #2 (2026-11-04) — an Ask answer may only carry the sources it
actually cites, numbered exactly as the model saw them.

Incident: "Which documents are PDFs?" was answered "1. Manu_task3.pdf [1]
2. DN-20260403-2CE7BB.pdf [2] 3. cover.pdf [4]", yet the citation list held
all four retrieved chunks, so qa-image.png shipped as [3]. Two causes:

  * `reconcile_citations` never read the answer's [n] markers — every
    retrieved chunk became a citation;
  * `_build_context` numbered the blocks it included while
    `build_citations` numbered every retrieved chunk, so one skipped
    (empty / over-budget) chunk shifted every later [n] onto the wrong
    citation.

Contract pinned here: the final list holds only cited sources, renumbered
1..k in rank order, with the answer text rewritten to the same numbers, so
`citations[i]["marker"] == i + 1` and each "[n]" resolves to
`citations[n - 1]`. Both web renderers rely on one of those two (the Ask
page keys on `marker`, the document chat's CitationList on position).
"""
from __future__ import annotations

import re
from unittest import mock

# tiktoken (used by build_sources) loads cl100k_base offline only after
# litellm has pointed TIKTOKEN_CACHE_DIR at its bundled copy.
import litellm  # noqa: F401
import pytest

from app.tasks.rag import (
    NO_ANSWER_SENTINEL,
    ask,
    build_citations,
    build_sources,
    cited_markers,
    reconcile,
    reconcile_citations,
    stream_ask,
    workspace_query,
)

_MARKER = re.compile(r"\[(\d+)\]")

TITLES = ["Manu_task3.pdf", "DN-20260403-2CE7BB.pdf", "qa-image.png", "cover.pdf"]


def _chunk(i: int, title: str, text: str | None = None) -> dict:
    return {
        "id": f"p-{i}", "score": 0.1 + i / 100,
        "text": f"Excerpt from {title}." if text is None else text,
        "document_id": f"00000000-0000-0000-0000-00000000000{i}",
        "document_title": title, "version_id": f"v-{i}",
        "workspace_id": "ws-1", "chunk_index": 0, "page": 1,
        "section_path": None, "start_char": 0, "end_char": 10,
    }


def _incident_citations() -> list[dict]:
    return build_citations([_chunk(i, t) for i, t in enumerate(TITLES)])


def _assert_text_and_list_agree(text: str, citations: list[dict]) -> None:
    assert [c["marker"] for c in citations] == list(range(1, len(citations) + 1))
    for n in (int(m) for m in _MARKER.findall(text)):
        assert 1 <= n <= len(citations), f"[{n}] points at no citation"
    assert set(int(m) for m in _MARKER.findall(text)) == {c["marker"] for c in citations}


# ---- reconcile: the incident ----------------------------------------------

INCIDENT_ANSWER = (
    "1. Manu_task3.pdf [1]\n2. DN-20260403-2CE7BB.pdf [2]\n3. cover.pdf [4]"
)


def test_uncited_source_is_dropped():
    text, cits = reconcile(INCIDENT_ANSWER, _incident_citations())
    titles = [c["document_title"] for c in cits]
    assert titles == ["Manu_task3.pdf", "DN-20260403-2CE7BB.pdf", "cover.pdf"]
    assert "qa-image.png" not in titles


def test_kept_sources_and_text_are_renumbered_together():
    text, cits = reconcile(INCIDENT_ANSWER, _incident_citations())
    assert text == "1. Manu_task3.pdf [1]\n2. DN-20260403-2CE7BB.pdf [2]\n3. cover.pdf [3]"
    _assert_text_and_list_agree(text, cits)
    # [3] in the new text is the chunk the model was shown as [4].
    assert cits[2]["document_title"] == "cover.pdf"
    assert cits[2]["document_id"].endswith("3")


def test_reconcile_citations_returns_the_same_list():
    _, cits = reconcile(INCIDENT_ANSWER, _incident_citations())
    assert reconcile_citations(INCIDENT_ANSWER, _incident_citations()) == cits


def test_input_citations_are_not_mutated():
    original = _incident_citations()
    reconcile(INCIDENT_ANSWER, original)
    assert [c["marker"] for c in original] == [1, 2, 3, 4]


def test_fully_cited_answer_is_returned_byte_for_byte():
    cits = build_citations([_chunk(0, "A"), _chunk(1, "B")])
    answer = "Alpha [1].\n\n- beta [2][1]\n\n```\n  code  [x]\n```\n"
    text, kept = reconcile(answer, cits)
    assert text == answer
    assert kept == cits


def test_renumbering_follows_rank_order_not_order_of_use():
    cits = build_citations([_chunk(i, t) for i, t in enumerate("ABCD")])
    text, kept = reconcile("D says x [4]; B says y [2].", cits)
    assert [c["document_title"] for c in kept] == ["B", "D"]
    assert text == "D says x [2]; B says y [1]."
    _assert_text_and_list_agree(text, kept)


def test_comma_marker_lists_are_understood_and_normalised():
    cits = build_citations([_chunk(i, t) for i, t in enumerate("ABC")])
    text, kept = reconcile("Both agree [1, 3].", cits)
    assert [c["document_title"] for c in kept] == ["A", "C"]
    assert text == "Both agree [1][2]."


def test_marker_pointing_at_no_source_is_removed():
    """Within the retrieval depth (rag_top_k = 8) a number with no source
    is a hallucinated marker: removed."""
    cits = build_citations([_chunk(0, "A"), _chunk(1, "B")])
    text, kept = reconcile("Fact [1]. Invented [5].", cits)
    assert text == "Fact [1]. Invented."
    assert [c["document_title"] for c in kept] == ["A"]
    _assert_text_and_list_agree(text, kept)


def test_answer_citing_nothing_keeps_no_citations():
    """Strict by design: a catalogue-only answer ("You have 3 PDFs") or an
    uncited answer must not be decorated with whatever was retrieved."""
    text, kept = reconcile("You have three PDF documents.", _incident_citations())
    assert text == "You have three PDF documents."
    assert kept == []


def test_years_and_long_numbers_are_not_markers():
    cits = build_citations([_chunk(0, "A")])
    text, kept = reconcile("Fiscal year [2024] closed [1].", cits)
    assert text == "Fiscal year [2024] closed [1]."
    assert len(kept) == 1


def test_cited_markers_in_order_of_first_use():
    assert cited_markers("x [3] y [1][3] z [2, 4]") == [3, 1, 2, 4]


# ---- review I3: only real citation markers are touched ------------------

def test_brackets_in_code_are_not_markers():
    cits = build_citations([_chunk(i, t) for i, t in enumerate("ABC")])
    answer = ("Use `items[0]` and `rows[2]`:\n\n```python\nx = arr[1]\n"
              "y = [2]\n```\n\nper the spec [3].")
    text, kept = reconcile(answer, cits)
    assert [c["document_title"] for c in kept] == ["C"]
    # Code is byte-for-byte; only the prose marker is renumbered.
    assert text == answer.replace("per the spec [3].", "per the spec [1].")


def test_unterminated_fence_is_still_code():
    cits = build_citations([_chunk(0, "A"), _chunk(1, "B")])
    text, kept = reconcile("Claim [2].\n```\nlist [1]", cits)
    assert [c["document_title"] for c in kept] == ["B"]
    assert text == "Claim [1].\n```\nlist [1]"


def test_indexes_and_names_glued_to_brackets_are_not_markers():
    cits = build_citations([_chunk(0, "A"), _chunk(1, "B")])
    answer = ("The file scan[1].pdf, my_list[1], obj.items[1], items[0], "
              "arr[1]=5 and x[1](y) are listed [2].")
    text, kept = reconcile(answer, cits)
    assert [c["document_title"] for c in kept] == ["B"]
    assert text == answer.replace("listed [2].", "listed [1].")
    _assert_reparse_matches(text, kept)


# ---- review round 2: glued citations ("claim[1]") ------------------------

def _assert_reparse_matches(text: str, kept: list[dict]) -> None:
    """Re-reading the final text finds exactly the kept markers, for the
    identifier-shaped literals these cases use. (Known exceptions — a
    decimal/domain token, a word character or "(" right after "]" — are
    in `reconcile`'s docstring.)"""
    from app.tasks.rag import _iter_markers, _marker_bound
    found = sorted({n for _m, nums in _iter_markers(text, _marker_bound(kept), len(kept))
                    for n in nums})
    assert found == [c["marker"] for c in kept], (text, found)


def _sources_in_order(text: str, cits: list[dict]) -> list[str]:
    """The source titles the text's markers point at, in reading order."""
    from app.tasks.rag import _iter_markers, _marker_bound
    by = {c["marker"]: c["document_title"] for c in cits}
    return [by[n] for _m, nums in _iter_markers(text, _marker_bound(cits), len(cits))
            for n in nums]


GLUED_CASES = [
    # answer, sources shown, expected text, expected kept titles
    ("A claim[1]. B claim [2].", "AB", "A claim[1]. B claim [2].", ["A", "B"]),
    ("Revenue was $5M in 2024[2]. Costs [3].", "ABC",
     "Revenue was $5M in 2024[1]. Costs [2].", ["B", "C"]),
    ("Revenue grew[2].", "AB", "Revenue grew[1].", ["B"]),
    ("الإيرادات[1].", "A", "الإيرادات[1].", ["A"]),
    ("收入增长了[2]。", "AB", "收入增长了[1]。", ["B"]),
    ("Both claim[1][3].", "ABC", "Both claim[1][2].", ["A", "C"]),
    ("Glued range claim[2-3], spaced [1].", "ABC",
     "Glued range claim[2][3], spaced [1].", ["A", "B", "C"]),
]


@pytest.mark.parametrize("answer,shown,expected,titles", GLUED_CASES)
def test_glued_citations_count_and_never_collide(answer, shown, expected, titles):
    cits = build_citations([_chunk(i, t) for i, t in enumerate(shown)])
    text, kept = reconcile(answer, cits)
    assert text == expected
    assert [c["document_title"] for c in kept] == titles
    _assert_reparse_matches(text, kept)
    # Every marker still points at the source it pointed at before.
    assert _sources_in_order(text, kept) == _sources_in_order(answer, cits)


def test_glued_number_beyond_the_sources_shown_is_literal_and_cannot_collide():
    """Only 2 sources were shown, so "claim[3]" is not a citation. After
    renumbering the kept list is [1] only: the leftover "[3]" can never be
    read as pointing at it."""
    cits = build_citations([_chunk(0, "A"), _chunk(1, "B")])
    text, kept = reconcile("Odd claim[3] here; real fact [2].", cits)
    assert text == "Odd claim[3] here; real fact [1]."
    assert [c["document_title"] for c in kept] == ["B"]
    _assert_reparse_matches(text, kept)


def test_identifier_literal_survives_renumbering_without_being_read_as_a_marker():
    cits = build_citations([_chunk(0, "A"), _chunk(1, "B")])
    text, kept = reconcile("Set my_list[1] first, then see [2].", cits)
    assert text == "Set my_list[1] first, then see [1]."
    _assert_reparse_matches(text, kept)


def test_adjacent_markers_still_work():
    cits = build_citations([_chunk(i, t) for i, t in enumerate("ABC")])
    text, kept = reconcile("Both [1][3].", cits)
    assert text == "Both [1][2]."
    assert [c["document_title"] for c in kept] == ["A", "C"]


def test_number_beyond_the_retrieval_depth_stays_literal():
    """A quotation's own reference ("[12]") is not a marker: the model is
    never shown more than rag_top_k (8) sources."""
    cits = build_citations([_chunk(0, "A")])
    answer = 'The paper says "as shown in [12], results hold" [1].'
    text, kept = reconcile(answer, cits)
    assert text == answer
    assert len(kept) == 1


def test_ranges_and_lists_expand_consistently():
    cits = build_citations([_chunk(i, t) for i, t in enumerate("ABCD")])
    for body in ("1-3", "1–3", "1—3", "1, 2, 3", "1; 2; 3", "1,2-3"):
        text, kept = reconcile(f"All agree [{body}].", cits)
        assert [c["document_title"] for c in kept] == ["A", "B", "C"], body
        assert text == "All agree [1][2][3].", body


def test_range_renumbers_around_a_gap():
    cits = build_citations([_chunk(i, t) for i, t in enumerate("ABCD")])
    text, kept = reconcile("First [2-4]; also [4].", cits)
    assert [c["document_title"] for c in kept] == ["B", "C", "D"]
    assert text == "First [1][2][3]; also [3]."


def test_range_beyond_the_depth_is_literal():
    cits = build_citations([_chunk(0, "A")])
    answer = "Pages [1-20] of the manual [1]."
    text, kept = reconcile(answer, cits)
    assert text == answer
    assert len(kept) == 1


def test_answer_made_only_of_markers_never_becomes_empty():
    cits = build_citations([_chunk(0, "A"), _chunk(1, "B")])
    for answer in ("[2]", " [2] ", "[1][2].", "[7]"):
        text, kept = reconcile(answer, cits)
        assert text == NO_ANSWER_SENTINEL, answer
        assert kept == [], answer


def test_dropped_marker_at_line_start_leaves_no_leading_space():
    cits = build_citations([_chunk(0, "A")])
    text, _ = reconcile("Intro [1].\n[5] Next line\n  [6] indented", cits)
    assert text == "Intro [1].\nNext line\n  indented"


def test_dropped_marker_mid_line_leaves_single_spaces():
    cits = build_citations([_chunk(0, "A")])
    text, _ = reconcile("a [5] b [1] c.[6] d", cits)
    assert text == "a b [1] c. d"


@pytest.mark.parametrize("answer,expected", [
    ("[1] [5] foo", "[1] foo"),
    ("claim [1] [5].", "claim [1]."),
    ("claim [1] [5] and more", "claim [1] and more"),
    ("(see [5])", "(see)"),
    ("A fact [1] [5]\nnext", "A fact [1]\nnext"),
    ("Arabic [5]، then [1].", "Arabic، then [1]."),
])
def test_dropped_marker_never_leaves_a_double_space_or_space_before_punctuation(
        answer, expected):
    cits = build_citations([_chunk(0, "A")])
    text, _ = reconcile(answer, cits)
    assert text == expected
    assert "  " not in text


# ---- review round 3: a dropped marker before a closing mark / hard break ---
# A dropped marker used to add one space whenever the next character was not
# in the "hugs the previous word" set. Before a closing `**`, `_`, `~`, `"`
# or `'` that space breaks the emphasis/quote ("**Revenue grew **" is not
# bold in CommonMark), and before a Markdown hard break it ate the break.

@pytest.mark.parametrize("answer,expected", [
    # closing emphasis / quote: strip the space before the marker
    ("**Revenue grew [5]** and fact [1].", "**Revenue grew** and fact [1]."),
    ("_Revenue grew [5]_ and fact [1].", "_Revenue grew_ and fact [1]."),
    ("~~Revenue grew [5]~~ and fact [1].", "~~Revenue grew~~ and fact [1]."),
    ('"Revenue grew [5]" and fact [1].', '"Revenue grew" and fact [1].'),
    ("'Revenue grew [5]' and fact [1].", "'Revenue grew' and fact [1]."),
    ("__Revenue grew [5]__ and fact [1].", "__Revenue grew__ and fact [1]."),
    # the marker follows a kept marker whose own space was already emitted
    ("**Revenue grew [1] [5]** and more.", "**Revenue grew [1]** and more."),
    # a Markdown hard break (two trailing spaces) survives
    ("Hard break [5]  \nnext [1].", "Hard break  \nnext [1]."),
    ("Hard break [5]  \r\nnext [1].", "Hard break  \r\nnext [1]."),
    ("A fact [1] [5]  \nnext", "A fact [1]  \nnext"),
    # one trailing space is not a hard break: nothing to keep
    ("Soft break [5] \nnext [1].", "Soft break\nnext [1]."),
    # a word, an opening bracket or an opening quote still gets its one space
    ("see [5]because [1].", "see because [1]."),
    ("see [5](text) [1].", "see (text) [1]."),
    ("see [5]\u201cquoted\u201d [1].", "see \u201cquoted\u201d [1]."),
    # the marker was followed by a space: the next token is its own token
    ("claim [5] **bold** text [1].", "claim **bold** text [1]."),
    ("claim [5] _it_ text [1].", "claim _it_ text [1]."),
    ('claim [5] "quoted" text [1].', 'claim "quoted" text [1].'),
    ("price [5] $5 total [1].", "price $5 total [1]."),
    ("| claim [5] | other [1] |", "| claim | other [1] |"),
])
def test_dropped_marker_leaves_the_right_space_before_marks_and_breaks(answer, expected):
    cits = build_citations([_chunk(0, "A")])
    text, kept = reconcile(answer, cits)
    assert text == expected
    assert [c["document_title"] for c in kept] == ["A"]


def test_dropped_marker_before_closing_emphasis_keeps_the_emphasis_valid():
    """The reader-visible bug: `**Revenue grew **` is not bold."""
    cits = build_citations([_chunk(0, "A")])
    text, _ = reconcile("**Revenue grew [5]** and fact [1].", cits)
    assert not re.search(r"\s\*\*(?!\w)", text.split(" and")[0])
    assert text.startswith("**Revenue grew**")


# ---- reconcile: "not found" still empties (BUG-11) -----------------------

def test_not_found_answer_keeps_no_citations():
    assert reconcile_citations(NO_ANSWER_SENTINEL, _incident_citations()) == []


def test_not_found_answer_loses_its_stray_markers_too():
    text, kept = reconcile(f"{NO_ANSWER_SENTINEL} [1]", _incident_citations())
    assert kept == []
    assert text == NO_ANSWER_SENTINEL


def test_empty_answer_or_no_citations():
    assert reconcile("", _incident_citations()) == ("", [])
    assert reconcile("Something [1].", []) == ("Something.", [])


# ---- the numbering the model sees == the numbering the client renders ----

def test_build_sources_numbers_citations_like_the_context():
    chunks = [_chunk(0, "Small"), _chunk(1, "Empty", text=""), _chunk(2, "Later")]
    context, included = build_sources(chunks, max_tokens=500)
    assert "[1] Small" in context and "[2] Later" in context
    cits = build_citations(included)
    assert [c["document_title"] for c in cits] == ["Small", "Later"]
    # The model cites the block headed [2]; the client must render "Later".
    _, kept = reconcile("Later says so [2].", cits)
    assert kept[0]["document_title"] == "Later"


def test_build_sources_skips_over_budget_chunk_without_shifting_markers():
    chunks = [_chunk(0, "Small", "short."), _chunk(1, "Huge", "word " * 3000),
              _chunk(2, "AlsoSmall", "also short.")]
    context, included = build_sources(chunks, max_tokens=200)
    assert [c["document_title"] for c in included] == ["Small", "AlsoSmall"]
    assert [c["marker"] for c in build_citations(included)] == [1, 2]


# ---- stream_ask: the final citation event --------------------------------

def _stub_stream(text: str):
    def _gen(*_a, **_kw):
        # Token-sized pieces, the way the provider streams them.
        for piece in re.findall(r"\S+\s*|\s+", text):
            yield piece, False, None
        yield "", True, {"model": "stub", "input_tokens": 10, "output_tokens": 5,
                         "cost_usd": 0.0, "elapsed_ms": 1, "full_text": text}
    return _gen


def _run_stream(answer: str, chunks: list[dict], **kw) -> list[tuple[str, dict]]:
    with mock.patch("app.tasks.rag._retrieve", return_value=chunks), \
         mock.patch("app.llm_gateway.stream_completion", new=_stub_stream(answer)):
        return list(stream_ask(
            tenant_id="t1", user_id="u1", user_groups=[], question="Which are PDFs?",
            scope="global", allowed_doc_ids=[c["document_id"] for c in chunks], **kw,
        ))


def test_stream_ask_final_citations_hold_only_the_cited_sources():
    events = _run_stream(INCIDENT_ANSWER, [_chunk(i, t) for i, t in enumerate(TITLES)])
    cit_events = [p["citations"] for t, p in events if t == "citations"]
    # Provisional list: everything the model is shown, as it is numbered.
    assert [c["document_title"] for c in cit_events[0]] == TITLES
    done = events[-1][1]
    assert events[-1][0] == "done"
    assert [c["document_title"] for c in done["citations"]] == [
        "Manu_task3.pdf", "DN-20260403-2CE7BB.pdf", "cover.pdf"]
    # The last citations event equals done's list (clients may use either).
    assert cit_events[-1] == done["citations"]
    assert done["full_text"].endswith("cover.pdf [3]")
    _assert_text_and_list_agree(done["full_text"], done["citations"])


def test_stream_ask_streams_provisional_numbering_then_done_replaces_it():
    events = _run_stream(INCIDENT_ANSWER, [_chunk(i, t) for i, t in enumerate(TITLES)])
    streamed = "".join(p["text"] for t, p in events if t == "chunk")
    assert streamed == INCIDENT_ANSWER  # matches the provisional list
    assert events[-1][1]["full_text"] != streamed


def test_stream_ask_no_extra_citation_event_when_everything_is_cited():
    chunks = [_chunk(0, "A"), _chunk(1, "B")]
    events = _run_stream("A [1] and B [2].", chunks)
    assert sum(1 for t, _ in events if t == "citations") == 1
    assert len(events[-1][1]["citations"]) == 2


def test_stream_ask_marker_after_a_skipped_chunk_resolves_to_the_right_source():
    chunks = [_chunk(0, "First"), _chunk(1, "Blank", text=""), _chunk(2, "Third")]
    events = _run_stream("Third says so [2].", chunks)
    first = [p["citations"] for t, p in events if t == "citations"][0]
    assert [c["document_title"] for c in first] == ["First", "Third"]
    done = events[-1][1]
    assert [c["document_title"] for c in done["citations"]] == ["Third"]
    assert done["full_text"] == "Third says so [1]."


# ---- the other two answer paths share the contract -----------------------

def test_workspace_query_markers_only_answer_returns_its_own_sentinel():
    chunks = [_chunk(0, "A"), _chunk(1, "B")]
    with mock.patch("app.tasks.rag.embed_single", return_value=[0.0] * 8), \
         mock.patch("app.tasks.rag._vector_search", return_value=chunks), \
         mock.patch("app.tasks.rag.rerank", return_value=[0.9, 0.8]), \
         mock.patch("app.llm_gateway.completion", return_value={
             "content": "[2]", "model": "stub", "input_tokens": 1,
             "output_tokens": 1, "cost_usd": 0.0}):
        out = workspace_query(tenant_id="t1", user_id="u1", user_groups=[],
                              question="q", workspace_id="ws-1",
                              allowed_doc_ids=[c["document_id"] for c in chunks])
    assert out["answer"] == "I don't know."
    assert out["citations"] == []


def test_workspace_query_drops_uncited_sources():
    chunks = [_chunk(i, t) for i, t in enumerate(TITLES)]
    with mock.patch("app.tasks.rag.embed_single", return_value=[0.0] * 8), \
         mock.patch("app.tasks.rag._vector_search", return_value=chunks), \
         mock.patch("app.tasks.rag.rerank", return_value=[0.9, 0.8, 0.7, 0.6]), \
         mock.patch("app.llm_gateway.completion", return_value={
             "content": INCIDENT_ANSWER, "model": "stub", "input_tokens": 1,
             "output_tokens": 1, "cost_usd": 0.0}):
        out = workspace_query(tenant_id="t1", user_id="u1", user_groups=[],
                              question="q", workspace_id="ws-1",
                              allowed_doc_ids=[c["document_id"] for c in chunks])
    assert [c["document_title"] for c in out["citations"]] == [
        "Manu_task3.pdf", "DN-20260403-2CE7BB.pdf", "cover.pdf"]
    _assert_text_and_list_agree(out["answer"], out["citations"])


def test_ask_numbers_citations_from_the_included_chunks():
    chunks = [_chunk(0, "First"), _chunk(1, "Blank", text=""), _chunk(2, "Third")]
    with mock.patch("app.tasks.rag.embed_single", return_value=[0.0] * 8), \
         mock.patch("app.tasks.rag._vector_search", return_value=chunks), \
         mock.patch("app.tasks.rag.rerank", return_value=[0.9, 0.8, 0.7]), \
         mock.patch("app.llm_gateway.completion", return_value={
             "content": "Third says so [2].", "model": "stub", "input_tokens": 1,
             "output_tokens": 1, "cost_usd": 0.0}):
        out = ask(tenant_id="t1", user_id="u1", user_groups=[], question="q",
                  allowed_doc_ids=[c["document_id"] for c in chunks])
    assert [c["document_title"] for c in out["citations"]] == ["Third"]
    assert out["answer"] == "Third says so [1]."
    assert out["sources"] == [{"document_id": chunks[2]["document_id"], "chunk_index": 0}]
