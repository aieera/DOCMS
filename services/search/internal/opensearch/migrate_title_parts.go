package opensearch

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"time"
)

// FilenameAnalyzer is the analyzer behind title.parts.
const FilenameAnalyzer = "filename_analyzer"

const filenameDelimiterFilter = "filename_word_delimiter"

// ErrIndexClosed reports a migration that ended with an index closed, or could
// not establish that none is. The start must stop on it: a closed index refuses
// every search and every write, and each refused event burns its MaxDeliver.
var ErrIndexClosed = errors.New("search index left closed")

// How long a run keeps trying to leave every index open, and how far apart.
var (
	reopenBudget     = time.Minute
	reopenRetryDelay = 5 * time.Second
)

// missingTitleParts selects documents indexed before title.parts existed.
var missingTitleParts = map[string]any{
	"bool": map[string]any{
		"must":     []any{map[string]any{"exists": map[string]any{"field": "title"}}},
		"must_not": []any{map[string]any{"exists": map[string]any{"field": titlePartsField}}},
	},
}

// MigrateTitleParts brings every existing tenant index up to the template's
// title.parts, which the template alone only gives to indices created after it
// was applied. In order, per index: add the analyzer (OpenSearch accepts that
// only on a closed index, so this is the one step that takes the index offline,
// briefly and once), add the sub-field to the mapping, then re-index in place
// the documents that lack it from their own _source.
//
// Every step checks first, so a run that dies partway is finished by the next
// start, and a migrated index costs three reads. The backfill runs as an
// OpenSearch task; its conflicts=proceed yields to a live write, which indexes
// the field anyway.
//
// However the run went, it ends by reopening whatever is closed, and returns
// ErrIndexClosed if that does not work out.
//
// Run it before the indexer consumes: see startIndexing in cmd/server/main.go.
func (c *RealClient) MigrateTitleParts(ctx context.Context) error {
	return errors.Join(c.migrateTitleParts(ctx), c.reopenClosedIndices(ctx))
}

// indexStatus is one row of _cat/indices.
type indexStatus struct {
	Index  string `json:"index"`
	Status string `json:"status"`
}

func (c *RealClient) listIndices(ctx context.Context) ([]indexStatus, error) {
	var indices []indexStatus
	if err := c.getJSON(ctx, "/_cat/indices/"+FederatedIndexPattern+"?format=json&h=index,status", &indices); err != nil {
		return nil, fmt.Errorf("list indices: %w", err)
	}
	return indices, nil
}

// reopenClosedIndices is the last step of every run. It covers what the steps
// cannot: a reopen of theirs that failed, a closed index they failed on before
// reaching its reopen, and one from an earlier crash they ran out of budget for.
// On a context of its own, as that budget may be what ended the run.
func (c *RealClient) reopenClosedIndices(ctx context.Context) error {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), reopenBudget)
	defer cancel()
	for {
		err := c.openEveryClosedIndex(ctx)
		if err == nil {
			return nil
		}
		select {
		case <-ctx.Done():
			return fmt.Errorf("%w: %w", ErrIndexClosed, err)
		case <-time.After(reopenRetryDelay):
		}
	}
}

func (c *RealClient) openEveryClosedIndex(ctx context.Context) error {
	indices, err := c.listIndices(ctx)
	if err != nil {
		return err
	}
	var errs []error
	for _, idx := range indices {
		if idx.Status == "close" {
			errs = append(errs, c.openIndex(ctx, idx.Index))
		}
	}
	return errors.Join(errs...)
}

func (c *RealClient) migrateTitleParts(ctx context.Context) error {
	indices, err := c.listIndices(ctx)
	if err != nil {
		return err
	}
	var errs []error
	for _, idx := range indices {
		if err := ctx.Err(); err != nil {
			errs = append(errs, err)
			break
		}
		if err := c.migrateIndexTitleParts(ctx, idx.Index, idx.Status == "close"); err != nil {
			errs = append(errs, fmt.Errorf("%s: %w", idx.Index, err))
		}
	}
	return errors.Join(errs...)
}

func (c *RealClient) migrateIndexTitleParts(ctx context.Context, index string, closed bool) error {
	settings, mapping, err := titlePartsDefinitions()
	if err != nil {
		return err
	}
	hasAnalyzer, err := c.hasFilenameAnalyzer(ctx, index)
	if err != nil {
		return fmt.Errorf("read settings: %w", err)
	}
	switch {
	case !hasAnalyzer:
		if addErr := c.addFilenameAnalyzer(ctx, index, settings); addErr != nil {
			return fmt.Errorf("add analyzer: %w", addErr)
		}
	case closed:
		// A crash between the two steps of addFilenameAnalyzer.
		if openErr := c.openIndex(ctx, index); openErr != nil {
			return fmt.Errorf("reopen: %w", openErr)
		}
	}

	hasMapping, err := c.hasTitlePartsMapping(ctx, index)
	if err != nil {
		return fmt.Errorf("read mapping: %w", err)
	}
	if !hasMapping {
		if _, mapErr := c.raw.doJSON(ctx, http.MethodPut, "/"+index+"/_mapping", mapping); mapErr != nil {
			return fmt.Errorf("add sub-field: %w", mapErr)
		}
	}

	counted, err := c.raw.doJSON(ctx, http.MethodPost, "/"+index+"/_count", map[string]any{"query": missingTitleParts})
	if err != nil {
		return fmt.Errorf("count pending: %w", err)
	}
	pending, _ := counted["count"].(float64)
	if pending == 0 {
		return nil
	}
	task, err := c.raw.doJSON(ctx, http.MethodPost,
		"/"+index+"/_update_by_query?conflicts=proceed&wait_for_completion=false&refresh=true",
		map[string]any{"query": missingTitleParts})
	if err != nil {
		return fmt.Errorf("start backfill: %w", err)
	}
	c.log.Info().Str("index", index).Float64("documents", pending).
		Interface("task", task["task"]).Msg("title.parts backfill started")
	return nil
}

// addFilenameAnalyzer closes the index around the settings write and always
// reopens it, on a context of its own: a closed index is down for search and
// indexing, so neither a failed write nor a canceled start may leave it so.
func (c *RealClient) addFilenameAnalyzer(ctx context.Context, index string, settings map[string]any) (err error) {
	defer func() {
		openCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
		defer cancel()
		err = errors.Join(err, c.openIndex(openCtx, index))
	}()
	if _, closeErr := c.raw.doJSON(ctx, http.MethodPost, "/"+index+"/_close", nil); closeErr != nil {
		return closeErr
	}
	_, err = c.raw.doJSON(ctx, http.MethodPut, "/"+index+"/_settings", settings)
	return err
}

func (c *RealClient) openIndex(ctx context.Context, index string) error {
	_, err := c.raw.doJSON(ctx, http.MethodPost, "/"+index+"/_open", nil)
	return err
}

func (c *RealClient) hasFilenameAnalyzer(ctx context.Context, index string) (bool, error) {
	var out map[string]struct {
		Settings struct {
			Index struct {
				Analysis struct {
					Analyzer map[string]json.RawMessage `json:"analyzer"`
				} `json:"analysis"`
			} `json:"index"`
		} `json:"settings"`
	}
	if err := c.getJSON(ctx, "/"+index+"/_settings", &out); err != nil {
		return false, err
	}
	_, ok := out[index].Settings.Index.Analysis.Analyzer[FilenameAnalyzer]
	return ok, nil
}

func (c *RealClient) hasTitlePartsMapping(ctx context.Context, index string) (bool, error) {
	var out map[string]struct {
		Mappings map[string]json.RawMessage `json:"mappings"`
	}
	if err := c.getJSON(ctx, "/"+index+"/_mapping/field/"+titlePartsField, &out); err != nil {
		return false, err
	}
	_, ok := out[index].Mappings[titlePartsField]
	return ok, nil
}

// titlePartsDefinitions reads the migration's settings and mapping bodies out of
// TemplateJSON, so an upgraded index and a new one cannot differ.
func titlePartsDefinitions() (settings, mapping map[string]any, err error) {
	var tpl struct {
		Template struct {
			Mappings struct {
				Properties map[string]json.RawMessage `json:"properties"`
			} `json:"mappings"`
			Settings struct {
				Analysis struct {
					Analyzer map[string]json.RawMessage `json:"analyzer"`
					Filter   map[string]json.RawMessage `json:"filter"`
				} `json:"analysis"`
			} `json:"settings"`
		} `json:"template"`
	}
	if err := json.Unmarshal([]byte(TemplateJSON), &tpl); err != nil {
		return nil, nil, fmt.Errorf("parse template: %w", err)
	}
	analysis := tpl.Template.Settings.Analysis
	settings = map[string]any{"analysis": map[string]any{
		"analyzer": map[string]any{FilenameAnalyzer: analysis.Analyzer[FilenameAnalyzer]},
		"filter":   map[string]any{filenameDelimiterFilter: analysis.Filter[filenameDelimiterFilter]},
	}}
	mapping = map[string]any{"properties": map[string]any{"title": tpl.Template.Mappings.Properties["title"]}}
	return settings, mapping, nil
}

// getJSON GETs path and decodes the body, which unlike doJSON's may be an array.
func (c *RealClient) getJSON(ctx context.Context, path string, out any) error {
	resp, err := c.raw.do(ctx, http.MethodGet, path, nil)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		return err
	}
	if resp.StatusCode >= 400 {
		return fmt.Errorf("opensearch GET %s: %d %s", path, resp.StatusCode, raw[:min(len(raw), 500)])
	}
	return json.Unmarshal(raw, out)
}
