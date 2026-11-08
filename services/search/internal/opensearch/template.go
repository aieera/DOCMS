package opensearch

// TemplateName is the OpenSearch index template name.
const TemplateName = "dms-documents-template"

// TemplateJSON is the full index template applied on startup. Includes
// mapping (strict), analysis (autocomplete edge-ngram, filename parts), and
// shard config.
//
// title.parts is the title split the way people read a file name: the standard
// tokenizer keeps "_" and letter.letter inside a word, so the delimiter filter
// splits on those and on camelCase, while the tokenizer still gives Arabic its
// words and CJK its single characters. `title` stays standard because an
// analyzer cannot change on a live index, and it holds the exact-name token.
// An index created before title.parts is upgraded by MigrateTitleParts.
const TemplateJSON = `{
  "index_patterns": ["dms-documents-*"],
  "template": {
    "mappings": {
      "dynamic": "strict",
      "properties": {
        "tenant_id":       {"type": "keyword"},
        "document_id":     {"type": "keyword"},
        "workspace_id":    {"type": "keyword"},
        "folder_id":       {"type": "keyword"},
        "folder_path":     {"type": "keyword"},
        "title": {
          "type": "text",
          "analyzer": "standard",
          "fields": {
            "keyword":      {"type": "keyword", "ignore_above": 256},
            "autocomplete": {"type": "text", "analyzer": "autocomplete_analyzer", "search_analyzer": "standard"},
            "parts":        {"type": "text", "analyzer": "filename_analyzer"}
          }
        },
        "description":     {"type": "text"},
        "content":         {"type": "text", "analyzer": "standard"},
        "content_snippet": {"type": "text", "index": false},
        "tags":            {"type": "keyword"},
        "document_class":  {"type": "keyword"},
        "lifecycle_state": {"type": "keyword"},
        "region_pin":      {"type": "keyword"},
        "mime_type":       {"type": "keyword"},
        "size_bytes":      {"type": "long"},
        "created_by":      {"type": "keyword"},
        "created_by_name": {"type": "keyword"},
        "created_at":      {"type": "date"},
        "updated_at":      {"type": "date"},
        "custom_metadata": {"type": "object", "dynamic": true},
        "readable_by":     {"type": "keyword"},
        "readable_by_users":  {"type": "keyword"},
        "readable_by_groups": {"type": "keyword"},
        "share_tokens":       {"type": "keyword"},
        "has_thumbnail":   {"type": "boolean"},
        "version_count":   {"type": "integer"},
        "extracted_entities": {
          "type": "object",
          "properties": {
            "people":        {"type": "keyword"},
            "organizations": {"type": "keyword"},
            "locations":     {"type": "keyword"},
            "dates":         {"type": "date", "format": "yyyy-MM-dd||yyyy-MM||yyyy"},
            "amounts":       {"type": "keyword"}
          }
        }
      }
    },
    "settings": {
      "number_of_shards": 3,
      "number_of_replicas": 1,
      "analysis": {
        "analyzer": {
          "autocomplete_analyzer": {
            "type": "custom",
            "tokenizer": "standard",
            "filter": ["lowercase", "autocomplete_filter"]
          },
          "filename_analyzer": {
            "type": "custom",
            "tokenizer": "standard",
            "filter": ["filename_word_delimiter", "lowercase"]
          }
        },
        "filter": {
          "autocomplete_filter": {
            "type": "edge_ngram",
            "min_gram": 2,
            "max_gram": 20
          },
          "filename_word_delimiter": {
            "type": "word_delimiter_graph",
            "generate_word_parts": true,
            "generate_number_parts": true,
            "split_on_case_change": true,
            "split_on_numerics": true,
            "preserve_original": false
          }
        }
      },
      "index.mapping.total_fields.limit": 500
    }
  },
  "priority": 200
}`
