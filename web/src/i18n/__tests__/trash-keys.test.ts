import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { relative, resolve, sep } from 'node:path'

import enCommon from '../../../public/locales/en/common.json'
import enDocuments from '../../../public/locales/en/documents.json'

// SP2 retired the Trash page's tabs, its old column headers and My Trash's
// own section (spec §7.8: "a unit test lists unused `trash.*` keys"). This
// test keeps them retired: every leaf key under `trash.*` and `my_trash.*`
// in the en catalogue has to appear as a string literal in a non-test source
// file, so a key whose reader is deleted fails here instead of rotting in
// both catalogues. SP3 (PF-17) adds `explorer.*` and `tags.*` to the same check, and its
// route switch adds `browse.*` and `selection.*` (the keys of the retired folder browser and its
// bulk bar went with them): every SP3 key is read as a literal. SP3's final wave adds `documents.*`
// (the rename and share dialogs) and `upload.*` (the per-file toasts and refusals of useUpload).
//
// SP4 (PF-4) adds the document viewer's own bundle, `public/locales/en/documents.json`, whose
// strings all sit under `viewer.*`: every leaf is read as a literal ('viewer.tab.overview', held
// by the VIEWER_TAB_LABEL map, never built from a template). That bundle is a different file from
// the `documents` section of common.json above, which the first block still covers. The label maps
// (`viewer.tab.*`, `viewer.mode.*`) are their own readers here: the guard passes with the maps
// alone, so a later task has to render them (the tab list, the mode control) for the keys to be used.
//
// The QA fix wave (2026-11-04) adds `route.*`: the route map's own names (lib/routeMeta.ts), and
// its review round adds `segment.*` in a block of its own (below). SP5 adds `clauses.*` with the
// rebuilt page (PF-16).
//
// SP5 (PF-16) adds `ask.*` once the rebuilt page had left its old keys unread.
//
// SP5 (PF-16) adds `reports.*`: the Overview, the builder and its save dialog, every key a literal
// (the field names in fields.ts, the channels in SaveReportDialog.tsx).
//
// Keys are matched as literals ('trash.restore'), which is why a key built
// from a template (`trash.seg_${v}`) counts as unused: write it out so a
// reader can grep for it. Plural leaves are matched by their base key
// ('trash.n_items' for n_items_one / n_items_other) the way t() addresses
// them. A few literal keys end in a CLDR category name by spec
// (trash.restored_one, trash.purged_many); their exact path is tried first.
const NAMESPACES = ['trash', 'my_trash', 'explorer', 'tags', 'browse', 'selection', 'documents', 'upload', 'route', 'ask', 'clauses', 'reports'] as const

const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/

function leafKeys(node: unknown, prefix = ''): string[] {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) return [prefix]
  return Object.entries(node as Record<string, unknown>).flatMap(([k, v]) =>
    leafKeys(v, prefix ? `${prefix}.${k}` : k),
  )
}

/** Drop block and line comments so a key named only in prose does not count as read. */
function stripComments(source: string): string {
  // A comment opens after whitespace (or a JSX brace), never inside a glob or
  // URL literal such as '/src/**/*.tsx' or 'https://host'.
  return source
    .replace(/(^|[\s{])\/\*[\s\S]*?\*\//g, '$1')
    .replace(/(^|[\s{])\/\/.*$/gm, '$1')
}

/** Every dotted-key-shaped string literal in the source (single, double or backtick quoted). */
function keyLiterals(source: string, into: Set<string>): void {
  const literal = /(['"`])(?:(?:common|documents):)?([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+)\1/g
  for (const m of stripComments(source).matchAll(literal)) into.add(m[2])
}

/** Leaf keys under `namespaces` that no source string literal names. */
function unusedKeys(catalogue: unknown, namespaces: readonly string[], sources: string[]): string[] {
  const literals = new Set<string>()
  for (const source of sources) keyLiterals(source, literals)
  const root = catalogue as Record<string, unknown>
  return namespaces
    .flatMap((ns) => (root[ns] === undefined ? [] : leafKeys(root[ns], ns)))
    .filter((full) => !literals.has(full) && !literals.has(full.replace(PLURAL_SUFFIX, '')))
}

/** True for a path (relative to src/) that holds tests, mocks or test setup. */
const isTestPath = (rel: string) =>
  /\.(test|spec)\.[jt]sx?$/.test(rel) || rel.split(sep).some((part) => part === '__tests__' || part === 'test')

const srcRoot = resolve(__dirname, '../..')

/** Non-test .ts/.tsx files under `dir`, as paths relative to src/. */
function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name)
    const rel = relative(srcRoot, full)
    if (entry.isDirectory()) out.push(...sourceFiles(full))
    else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts') && !isTestPath(rel)) out.push(rel)
  }
  return out
}

describe('trash.*, my_trash.*, explorer.*, tags.*, browse.*, selection.*, documents.*, upload.*, route.*, ask.*, clauses.* and reports.* keys', () => {
  it('are all read by some non-test source file', () => {
    const files = sourceFiles(srcRoot)
    // Guard the scan itself: it has to be walking the real source tree.
    expect(files.length).toBeGreaterThan(300)
    expect(files.filter(isTestPath)).toEqual([])
    const sources = files.map((f) => readFileSync(resolve(srcRoot, f), 'utf8'))
    expect(unusedKeys(enCommon, NAMESPACES, sources)).toEqual([])
  })

  it('are not vacuous: every checked namespace holds keys', () => {
    const root = enCommon as unknown as Record<string, unknown>
    for (const ns of NAMESPACES) expect(leafKeys(root[ns], ns).length, ns).toBeGreaterThan(1)
  })
})

// QA review X Minor 1: 64 `segment.*` labels rotted once segmentLabels.ts went (the route map names
// every crumb now) and no check noticed. The bucket keeps one live key, `segment.with_count`, so it
// has its own block: the shared one above wants more than one key per namespace.
describe('segment.* keys', () => {
  it('are all read by some non-test source file', () => {
    const files = sourceFiles(srcRoot)
    expect(files.length).toBeGreaterThan(300)
    const sources = files.map((f) => readFileSync(resolve(srcRoot, f), 'utf8'))
    expect(unusedKeys(enCommon, ['segment'], sources)).toEqual([])
  })

  it('are not vacuous: the bucket holds its count label', () => {
    expect(leafKeys((enCommon as unknown as Record<string, unknown>).segment, 'segment')).toContain('segment.with_count')
  })
})

describe('documents.json viewer.* keys', () => {
  it('are all read by some non-test source file', () => {
    const files = sourceFiles(srcRoot)
    expect(files.length).toBeGreaterThan(300)
    const sources = files.map((f) => readFileSync(resolve(srcRoot, f), 'utf8'))
    expect(unusedKeys(enDocuments, ['viewer'], sources)).toEqual([])
  })

  it('are not vacuous: the bundle holds viewer keys', () => {
    expect(leafKeys((enDocuments as Record<string, unknown>).viewer, 'viewer').length).toBeGreaterThan(1)
  })

  it('reports a viewer key nothing reads, and accepts a documents: prefix on a reader', () => {
    const catalogue = { viewer: { tab: { overview: 'a', dead: 'b' }, mode: { text: 'c' } } }
    const read = [`t('viewer.tab.overview')`, `i18n.t('documents:viewer.mode.text')`]
    expect(unusedKeys(catalogue, ['viewer'], read)).toEqual(['viewer.tab.dead'])
    expect(unusedKeys(catalogue, ['viewer'], [`t('viewer.tab.' + tab)`, `t(\`viewer.mode.\${mode}\`)`])).toEqual([
      'viewer.tab.overview',
      'viewer.tab.dead',
      'viewer.mode.text',
    ])
  })
})

describe('the unused-key checker', () => {
  const catalogue = {
    trash: {
      used: 'a',
      unused: 'b',
      in_comment: 'c',
      from_template: 'd',
      pair_one: 'e',
      pair_other: 'f',
      restored_one: 'g',
      purged_many: 'h',
      retired_pair_one: 'i',
      retired_pair_other: 'j',
    },
    my_trash: { empty: 'k', heading: 'l' },
    other: { never_checked: 'm' },
  }
  const sources = [
    `t('trash.used'); t("trash.pair"); t('common:my_trash.empty')`,
    `// t('trash.in_comment') was the old title\nconst x = t('trash.restored_one')`,
    '/* t("trash.in_comment") */ t(`trash.${suffix}`); t(`trash.from_${what}`)',
    `const href = 'https://example.com/a'; t('trash.purged_many') // trash.unused`,
  ]

  it('reports every key with no literal reader (red fixture)', () => {
    expect(unusedKeys(catalogue, NAMESPACES, sources)).toEqual([
      'trash.unused',
      'trash.in_comment',
      'trash.from_template',
      'trash.retired_pair_one',
      'trash.retired_pair_other',
      'my_trash.heading',
    ])
  })

  it('counts a plural leaf as read through its base key', () => {
    const found = unusedKeys(catalogue, NAMESPACES, sources)
    expect(found).not.toContain('trash.pair_one')
    expect(found).not.toContain('trash.pair_other')
  })

  it('counts literal keys that end in a plural category by their exact path', () => {
    const found = unusedKeys(catalogue, NAMESPACES, sources)
    expect(found).not.toContain('trash.restored_one')
    expect(found).not.toContain('trash.purged_many')
  })

  it('reads a key one section down by its dotted path, and skips a namespace the catalogue lacks', () => {
    const nested = { explorer: { move: { title_one: 'a', title_other: 'b', root_disabled: 'c', dead: 'd' } } }
    const read = [`t('explorer.move.title', { count })`, `t("explorer.move.root_disabled")`]
    expect(unusedKeys(nested, NAMESPACES, read)).toEqual(['explorer.move.dead'])
    expect(unusedKeys({}, NAMESPACES, read)).toEqual([])
  })

  it('reports nothing once every key is read', () => {
    const all = [
      `t('trash.used') t('trash.unused') t('trash.in_comment') t('trash.from_template')`,
      `t('trash.pair') t('trash.restored_one') t('trash.purged_many') t('trash.retired_pair')`,
      `t('my_trash.empty') t('my_trash.heading')`,
    ]
    expect(unusedKeys(catalogue, NAMESPACES, all)).toEqual([])
  })
})
