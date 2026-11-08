package opensearch

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"

	"github.com/aieera/sedoc/services/search/internal/model"
)

// QA 2026-11-07: the standard analyzer leaves "_" inside a token, so
// "erp_competitor_pricing_q3.xlsx" indexed as one word and "pricing" could not
// find it. title.parts is the split view of the same title; `title` itself
// stays standard so exact-title behaviour and highlighting do not move.
func TestTemplateJSON_TitlePartsSubField(t *testing.T) {
	var parsed map[string]any
	if err := json.Unmarshal([]byte(TemplateJSON), &parsed); err != nil {
		t.Fatal(err)
	}
	tmpl := parsed["template"].(map[string]any)
	props := tmpl["mappings"].(map[string]any)["properties"].(map[string]any)
	title := props["title"].(map[string]any)
	if title["analyzer"] != "standard" {
		t.Errorf("title must stay on the standard analyzer, got %v", title["analyzer"])
	}
	fields := title["fields"].(map[string]any)
	for _, kept := range []string{"keyword", "autocomplete"} {
		if _, ok := fields[kept]; !ok {
			t.Errorf("title.%s must be kept", kept)
		}
	}
	parts, ok := fields["parts"].(map[string]any)
	if !ok {
		t.Fatal("title.parts sub-field missing")
	}
	if parts["analyzer"] != FilenameAnalyzer {
		t.Errorf("title.parts analyzer = %v", parts["analyzer"])
	}

	analysis := tmpl["settings"].(map[string]any)["analysis"].(map[string]any)
	analyzer, ok := analysis["analyzer"].(map[string]any)[FilenameAnalyzer].(map[string]any)
	if !ok {
		t.Fatal("filename analyzer not defined")
	}
	filters, _ := analyzer["filter"].([]any)
	if len(filters) != 2 || filters[1] != "lowercase" {
		t.Fatalf("the delimiter must run before lowercase or camelCase is lost: %v", filters)
	}
	delimiter, ok := analysis["filter"].(map[string]any)[filters[0].(string)].(map[string]any)
	if !ok {
		t.Fatalf("filter %v not defined", filters[0])
	}
	if delimiter["type"] != "word_delimiter_graph" || delimiter["split_on_case_change"] != true {
		t.Errorf("delimiter filter = %v", delimiter)
	}
	// Overlapping tokens would turn the field into a graph; the title field
	// already holds the whole name, so the parts stay a plain token list.
	if delimiter["preserve_original"] != false {
		t.Errorf("preserve_original must be off: %v", delimiter)
	}
}

func searchClauses(t *testing.T, q map[string]any) []any {
	t.Helper()
	boolQ := q["query"].(map[string]any)["bool"].(map[string]any)
	musts := boolQ["must"].([]any)
	if len(musts) != 1 {
		t.Fatalf("want one must clause, got %d", len(musts))
	}
	inner, ok := musts[0].(map[string]any)["bool"].(map[string]any)
	if !ok {
		t.Fatalf("must clause is not a bool: %v", musts[0])
	}
	if inner["minimum_should_match"] != 1 {
		t.Fatalf("minimum_should_match = %v", inner["minimum_should_match"])
	}
	return inner["should"].([]any)
}

func partsMatch(t *testing.T, clause any) map[string]any {
	t.Helper()
	match, ok := clause.(map[string]any)["match"].(map[string]any)
	if !ok {
		t.Fatalf("not a match clause: %v", clause)
	}
	m, ok := match[titlePartsField].(map[string]any)
	if !ok {
		t.Fatalf("match is not on %s: %v", titlePartsField, match)
	}
	return m
}

func TestBuildSearchQuery_MatchesFilenameParts(t *testing.T) {
	q := BuildSearchQuery(&model.SearchRequest{TenantID: "t", UserID: "u", Query: "pricing"})
	should := searchClauses(t, q)
	if len(should) != 2 {
		t.Fatalf("want the multi_match and one parts clause, got %d", len(should))
	}
	if _, ok := should[0].(map[string]any)["multi_match"]; !ok {
		t.Fatalf("first clause must be the existing multi_match: %v", should[0])
	}
	m := partsMatch(t, should[1])
	if m["query"] != "pricing" || m["operator"] != "and" {
		t.Fatalf("parts clause = %v", m)
	}
	if m["fuzziness"] != "AUTO" {
		t.Errorf("parts clause must keep typo tolerance: %v", m)
	}
}

// "contract.pdf" must not match every PDF: the name's parts are ANDed, while
// separate words stay ORed as they are on every other field.
func TestBuildSearchQuery_ANDsPartsWithinAWordOnly(t *testing.T) {
	q := BuildSearchQuery(&model.SearchRequest{TenantID: "t", UserID: "u", Query: "annual  contract.pdf"})
	should := searchClauses(t, q)
	if len(should) != 3 {
		t.Fatalf("want multi_match + one clause per word, got %d", len(should))
	}
	if got := partsMatch(t, should[1])["query"]; got != "annual" {
		t.Errorf("first word = %v", got)
	}
	if got := partsMatch(t, should[2])["query"]; got != "contract.pdf" {
		t.Errorf("second word = %v", got)
	}
}

func TestBuildSearchQuery_CapsPartsClauses(t *testing.T) {
	long := strings.Repeat("word ", maxTitlePartsWords+10)
	q := BuildSearchQuery(&model.SearchRequest{TenantID: "t", UserID: "u", Query: long})
	if got := len(searchClauses(t, q)); got != maxTitlePartsWords+1 {
		t.Fatalf("clauses = %d, want the multi_match + %d", got, maxTitlePartsWords)
	}
}

func TestBuildSearchQuery_HighlightsTitleParts(t *testing.T) {
	q := BuildSearchQuery(&model.SearchRequest{TenantID: "t", UserID: "u", Query: "pricing", Highlight: true})
	hl := q["highlight"].(map[string]any)
	if _, ok := hl["fields"].(map[string]any)[titlePartsField]; !ok {
		t.Fatal("title.parts must be highlighted, or a hit on it renders without a <mark>")
	}
	fields := hl["highlight_query"].(map[string]any)["multi_match"].(map[string]any)["fields"].([]string)
	found := false
	for _, f := range fields {
		found = found || f == titlePartsField
	}
	if !found {
		t.Fatalf("highlight_query fields = %v", fields)
	}
}

func TestParseSearchResult_FoldsTitlePartsHighlightIntoTitle(t *testing.T) {
	hit := func(highlight map[string]any) map[string]any {
		return map[string]any{"hits": map[string]any{"hits": []any{
			map[string]any{"_id": "d", "highlight": highlight},
		}}}
	}
	res, err := parseSearchResult(hit(map[string]any{
		titlePartsField: []any{"erp_<mark>pricing</mark>.xlsx"},
	}))
	if err != nil {
		t.Fatal(err)
	}
	want := map[string][]string{"title": {"erp_<mark>pricing</mark>.xlsx"}}
	if got := res.Hits[0].Highlight; !reflect.DeepEqual(got, want) {
		t.Fatalf("highlight = %v", got)
	}

	res, err = parseSearchResult(hit(map[string]any{
		"title":         []any{"<mark>report.pdf</mark>"},
		titlePartsField: []any{"<mark>report</mark>.pdf"},
	}))
	if err != nil {
		t.Fatal(err)
	}
	want = map[string][]string{"title": {"<mark>report.pdf</mark>"}}
	if got := res.Hits[0].Highlight; !reflect.DeepEqual(got, want) {
		t.Fatalf("a title highlight must win: %v", got)
	}
}

func TestBuildSuggestQuery_MatchesFilenameParts(t *testing.T) {
	body := BuildSuggestQuery(&model.SearchRequest{TenantID: "t", UserID: "u"}, "pric", 10)
	raw, _ := json.Marshal(body)
	if !strings.Contains(string(raw), `"match_phrase_prefix":{"title.parts"`) {
		t.Fatalf("suggest must prefix-match title.parts: %s", raw)
	}
}

func TestBuildAutocompleteQuery_MatchesFilenameParts(t *testing.T) {
	raw, _ := json.Marshal(BuildAutocompleteQuery("t", "u", nil, "pricing", 10))
	if !strings.Contains(string(raw), titlePartsField) {
		t.Fatalf("autocomplete must search title.parts: %s", raw)
	}
}

// Autocomplete as search: "contract.pdf" asks for contract and pdf, not for
// every PDF. title.parts inside the multi_match got its default OR.
func TestBuildAutocompleteQuery_ANDsPartsWithinAWord(t *testing.T) {
	should := searchClauses(t, BuildAutocompleteQuery("t", "u", nil, "contract.pdf", 10))
	if len(should) != 2 {
		t.Fatalf("want the multi_match and one parts clause, got %d", len(should))
	}
	multiMatch, ok := should[0].(map[string]any)["multi_match"].(map[string]any)
	if !ok {
		t.Fatalf("first clause must be the multi_match: %v", should[0])
	}
	for _, f := range multiMatch["fields"].([]string) {
		if strings.HasPrefix(f, titlePartsField) {
			t.Fatalf("title.parts must not stay in the ORed multi_match: %v", multiMatch["fields"])
		}
	}
	m := partsMatch(t, should[1])
	if m["query"] != "contract.pdf" || m["operator"] != "and" {
		t.Fatalf("parts clause = %v", m)
	}
}

func TestBuildFederatedSearchQuery_MatchesFilenameParts(t *testing.T) {
	q := BuildFederatedSearchQuery(&model.SearchRequest{Query: "pricing"})
	should := searchClauses(t, q)
	if got := partsMatch(t, should[1])["query"]; got != "pricing" {
		t.Fatalf("parts clause query = %v", got)
	}
}
