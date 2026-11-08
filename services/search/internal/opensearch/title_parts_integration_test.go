//go:build integration
// +build integration

// Filename search against a real OpenSearch 2.12, through the service's own
// query builder: the words inside a file name are findable, and nothing the
// standard analyzer already did well moved (exact names, Arabic, CJK, ranking,
// highlighting). The second half builds an index the way production has it
// today, with the old mapping, and runs the migration over it.
package opensearch

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/rs/zerolog"
	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/pkg/testutil"
	"github.com/aieera/sedoc/services/search/internal/model"
)

const (
	partsTenant = "11111111-2222-3333-4444-555555555555"
	partsUser   = "00000000-0000-0000-0000-00000000000a"
)

type partsCluster struct {
	ctx context.Context
	osc *RealClient
	url string
}

func newPartsCluster(t *testing.T) *partsCluster {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 300*time.Second)
	t.Cleanup(cancel)
	url, cleanup, err := testutil.NewOpenSearchContainer(ctx)
	require.NoError(t, err)
	t.Cleanup(cleanup)
	osc, err := NewReal(ctx, Config{URL: url, Logger: zerolog.Nop()})
	require.NoError(t, err)
	return &partsCluster{ctx: ctx, osc: osc, url: url}
}

func (c *partsCluster) index(t *testing.T, tenant string, titles ...string) {
	t.Helper()
	for i, title := range titles {
		doc := map[string]any{
			"tenant_id": tenant, "document_id": fmt.Sprintf("doc-%d", i), "title": title,
			"size_bytes": 10, "readable_by_users": []string{partsUser},
		}
		path := fmt.Sprintf("/%s/_doc/doc-%d?routing=%s", indexName(tenant), i, tenant)
		_, err := c.osc.raw.doJSON(c.ctx, http.MethodPut, path, doc)
		require.NoError(t, err)
	}
	c.refresh(t, tenant)
}

func (c *partsCluster) refresh(t *testing.T, tenant string) {
	t.Helper()
	_, err := c.osc.raw.doJSON(c.ctx, http.MethodPost, "/"+indexName(tenant)+"/_refresh", nil)
	require.NoError(t, err)
}

func (c *partsCluster) search(t *testing.T, tenant, query string) []RawHit {
	t.Helper()
	res, err := c.osc.Search(c.ctx, tenant, BuildSearchQuery(&model.SearchRequest{
		TenantID: tenant, UserID: partsUser, Query: query, Highlight: true, PageSize: 50,
	}))
	require.NoError(t, err)
	return res.Hits
}

func titles(hits []RawHit) []string {
	out := make([]string, 0, len(hits))
	for _, h := range hits {
		title, _ := h.Source["title"].(string)
		out = append(out, title)
	}
	return out
}

func TestIntegration_TitleParts(t *testing.T) {
	c := newPartsCluster(t)
	require.NoError(t, c.osc.EnsureIndex(c.ctx, partsTenant))
	c.index(t, partsTenant,
		"erp_competitor_pricing_q3.xlsx",
		"Pricing",
		"board-minutes.2024.docx",
		"QuarterlyReport.pdf",
		"Contract.pdf",
		"Invoice.pdf",
		"تقرير_الأسعار_2024.pdf",
		"契約書_2024.pdf",
	)

	found := func(query string) []string { return titles(c.search(t, partsTenant, query)) }

	t.Run("words inside a name", func(t *testing.T) {
		require.Contains(t, found("pricing"), "erp_competitor_pricing_q3.xlsx")
		require.Contains(t, found("competitor"), "erp_competitor_pricing_q3.xlsx")
		require.Contains(t, found("minutes"), "board-minutes.2024.docx")
		require.Contains(t, found("2024"), "board-minutes.2024.docx")
		require.Contains(t, found("Quarterly"), "QuarterlyReport.pdf")
		require.Contains(t, found("report"), "QuarterlyReport.pdf")
	})

	t.Run("exact name ranks first and floods nothing", func(t *testing.T) {
		require.Equal(t, "erp_competitor_pricing_q3.xlsx", found("erp_competitor_pricing_q3.xlsx")[0])
		require.Equal(t, []string{"Contract.pdf"}, found("Contract.pdf"),
			"a dotted query must not match every PDF")
		require.Equal(t, []string{"erp_competitor_pricing_q3.xlsx"}, found("competitor_pricing"))
	})

	t.Run("a whole-word title outranks part of a name", func(t *testing.T) {
		require.Equal(t, []string{"Pricing", "erp_competitor_pricing_q3.xlsx"}, found("pricing"))
	})

	t.Run("a typo still finds a part", func(t *testing.T) {
		require.Contains(t, found("competitr"), "erp_competitor_pricing_q3.xlsx")
	})

	t.Run("Arabic", func(t *testing.T) {
		require.Equal(t, []string{"تقرير_الأسعار_2024.pdf"}, found("الأسعار"))
		require.Equal(t, []string{"تقرير_الأسعار_2024.pdf"}, found("تقرير"))
	})

	t.Run("CJK", func(t *testing.T) {
		require.Contains(t, found("契約"), "契約書_2024.pdf")
	})

	t.Run("highlight lands on the part", func(t *testing.T) {
		hits := c.search(t, partsTenant, "competitor")
		require.Len(t, hits, 1)
		require.Equal(t, []string{"erp_<mark>competitor</mark>_pricing_q3.xlsx"}, hits[0].Highlight["title"])
		require.NotContains(t, hits[0].Highlight, titlePartsField)
	})

	t.Run("highlight stays on a camelCase part", func(t *testing.T) {
		hits := c.search(t, partsTenant, "report")
		require.Len(t, hits, 1)
		require.Equal(t, []string{"Quarterly<mark>Report</mark>.pdf"}, hits[0].Highlight["title"])
	})

	t.Run("suggest reaches into a name", func(t *testing.T) {
		res, err := c.osc.Search(c.ctx, partsTenant, BuildSuggestQuery(&model.SearchRequest{
			TenantID: partsTenant, UserID: partsUser,
		}, "compet", 10))
		require.NoError(t, err)
		require.Contains(t, titles(res.Hits), "erp_competitor_pricing_q3.xlsx")
	})
}

// oldTemplateIndexBody is TemplateJSON as it was before title.parts.
func oldTemplateIndexBody(t *testing.T) map[string]any {
	t.Helper()
	var tpl map[string]any
	require.NoError(t, json.Unmarshal([]byte(TemplateJSON), &tpl))
	body := tpl["template"].(map[string]any)
	title := body["mappings"].(map[string]any)["properties"].(map[string]any)["title"].(map[string]any)
	delete(title["fields"].(map[string]any), "parts")
	analysis := body["settings"].(map[string]any)["analysis"].(map[string]any)
	delete(analysis["analyzer"].(map[string]any), FilenameAnalyzer)
	delete(analysis["filter"].(map[string]any), filenameDelimiterFilter)
	return body
}

func TestIntegration_MigrateTitleParts(t *testing.T) {
	c := newPartsCluster(t)
	// Created explicitly, which is how an index that predates this template
	// looks: analysis and mapping fixed at creation, template long replaced.
	// The template is out of the way so it cannot quietly merge the new field.
	_, err := c.osc.raw.doJSON(c.ctx, http.MethodDelete, "/_index_template/"+TemplateName, nil)
	require.NoError(t, err)
	_, err = c.osc.raw.doJSON(c.ctx, http.MethodPut, "/"+indexName(partsTenant), oldTemplateIndexBody(t))
	require.NoError(t, err)
	c.index(t, partsTenant, "erp_competitor_pricing_q3.xlsx", "Contract.pdf")

	require.Empty(t, c.search(t, partsTenant, "pricing"),
		"the old mapping is the bug: the word inside the name cannot be found")
	require.Equal(t, []string{"Contract.pdf"}, titles(c.search(t, partsTenant, "Contract.pdf")),
		"an unmigrated index keeps answering under the new query")

	require.NoError(t, c.osc.MigrateTitleParts(c.ctx))

	require.Eventually(t, func() bool {
		c.refresh(t, partsTenant)
		return len(c.search(t, partsTenant, "pricing")) == 1
	}, 30*time.Second, 200*time.Millisecond, "the backfill should make the old document findable")

	// New documents take the new field straight away.
	c.index(t, partsTenant, "erp_competitor_pricing_q3.xlsx", "Contract.pdf", "board-minutes.docx")
	require.Equal(t, []string{"board-minutes.docx"}, titles(c.search(t, partsTenant, "minutes")))

	// Live partial updates and the old sub-fields survive the upgrade.
	require.NoError(t, c.osc.PartialUpdate(c.ctx, partsTenant, "doc-1", map[string]any{"title": "Renamed_contract.pdf"}))
	c.refresh(t, partsTenant)
	require.Equal(t, []string{"Renamed_contract.pdf"}, titles(c.search(t, partsTenant, "renamed")))
	res, err := c.osc.Search(c.ctx, partsTenant, map[string]any{
		"query": map[string]any{"term": map[string]any{"title.keyword": "Renamed_contract.pdf"}},
	})
	require.NoError(t, err)
	require.Len(t, res.Hits, 1)

	// Running it again is a no-op: the index stays open and nothing is lost.
	require.NoError(t, c.osc.MigrateTitleParts(c.ctx))
	cat, err := c.osc.raw.do(c.ctx, http.MethodGet, "/_cat/indices/"+indexName(partsTenant)+"?h=status", nil)
	require.NoError(t, err)
	defer func() { _ = cat.Body.Close() }()
	buf := make([]byte, 16)
	n, _ := cat.Body.Read(buf)
	require.Equal(t, "open", strings.TrimSpace(string(buf[:n])))
}
