package pades

import (
	"bytes"
	"context"
	"encoding/hex"
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

// Multi-revision tamper evidence (S-12).
//
// A signature's ByteRange covers the file as it was when that signature
// was applied. Every later signer, document timestamp or LTV embed appends
// an incremental update, so in any multi-signature PDF the earlier
// signatures are followed by bytes they do not cover. Those bytes are
// acceptable only when they are incremental updates that add signatures,
// timestamps or validation material, and nothing that changes what the
// earlier signer saw. laterRevisionsAllowed decides that, conservatively:
// anything it cannot positively classify is reported as tampering.
//
// An appended region passes when all of these hold:
//
//   - it ends with %%EOF (whitespace after it is tolerated);
//   - it has at least one xref section, classic or stream, every one
//     parses, and every startxref in it points at one of its own; a
//     cross-reference stream no startxref reaches, a hybrid /XRefStm or an
//     object stream is refused, and so is an object that does not parse
//     (objstreams.go);
//   - each section's trailer parses, and its /Prev names the section before
//     it, the first one the section the signed revision's last startxref
//     names: a reader follows that chain, so a gap in it would drop a signed
//     revision. No trailer may add /Encrypt or shrink /Size;
//   - every in-use xref entry points at a header of that object inside
//     the region, no entry frees an object that existed before, and none
//     places an object in an object stream;
//   - every /Root in it names the catalog the signed revision's trailer
//     names;
//   - every object it defines is either new, or a redefinition of one of
//     the objects below, identified by where the previous revision
//     references it — never by the keys it happens to carry:
//     the catalog named by /Root (only /AcroForm, /DSS, /Extensions,
//     /Version and /Metadata may change), the AcroForm the catalog names
//     (only /Fields and /SigFlags), a page (only /Annots), a signature
//     field not yet signed (a signed one may only be re-emitted
//     unchanged), the /DSS dict, its /VRI dicts, its /Certs /OCSPs /CRLs
//     streams, the catalog's XMP /Metadata stream, or the trailer /Info;
//   - no other stream is redefined unless its body is byte-identical (a
//     dict comparison alone never covers a stream: that is where page
//     content, images and form XObjects live);
//   - /Annots and /Fields only grow, and every added entry is a
//     signature field or a widget of one;
//   - a signature field that paints on the page (an appearance and a
//     rectangle with area), added or given its appearance after signing,
//     is signed by a later signature whose signed range contains it.
//     Otherwise it can draw anything over the signed page: that one change
//     is reported on its own (errVisibleFieldAdded), when nothing else is
//     wrong.
//
// New objects are not inspected: they can only change the document if an
// existing object is changed to reference them, and those changes are
// exactly what the rules above restrict. That needs the number to be truly
// new, so a number the earlier revisions already reference is refused: it
// would give a dangling reference content after signing.
//
// All of that compares the update with what the signer saw, which only the
// signed revision's own cross-reference chain says. So the chain is walked
// the way a reader walks it (readSignedXref), and any of it this package
// cannot follow fails the check: an unreadable section, or an entry that
// does not land on a definition it can read. The file scan alone would miss
// what an author hides from it, and a hidden object looks new.

// gapIsContents reports whether the signed ranges start at byte 0 and the
// unsigned gap between them is exactly this signature's /Contents hex
// string. Anything else leaves other bytes of the file unsigned.
func gapIsContents(raw []byte, s *signatureBlock) bool {
	if s.ByteRange[0] != 0 || s.ContentsEnd <= s.ContentsStart || !byteRangeSane(s.ByteRange, int64(len(raw))) {
		return false
	}
	return s.ByteRange[0]+s.ByteRange[1] == int64(s.ContentsStart) && s.ByteRange[2] == int64(s.ContentsEnd)
}

// Bounds for the revision index on hostile input.
const (
	maxIndexedObjects = 1 << 20
	maxXrefEntries    = 1 << 20
	maxValueDepth     = 32
	// maxLexed caps what the value lexer reads over one document. One value
	// may run to maxDictWalk and values may overlap, so the file size does
	// not bound the sum. An honest document reads each object about once,
	// plus its decoded object streams.
	maxLexed = 4 * maxStreamInflate
)

// The whole-file scans below use bytes.Index on a literal and then check
// the surroundings by hand: regexps without a literal prefix run at a few
// tens of MB/s, too slow for a 64 MiB upload under the 10 s budget.
var (
	objHeadRE   = regexp.MustCompile(`^(\d+)\s+(\d+)\s+obj\b`)
	startxrefRE = regexp.MustCompile(`startxref\s+(\d+)`)
	rootRefRE2  = regexp.MustCompile(`/Root\s+(\d+)\s+(\d+)\s+R`)
	infoRefRE   = regexp.MustCompile(`/Info\s+(\d+)\s+(\d+)\s+R`)
	trailerRE   = regexp.MustCompile(`trailer\s*(?:<<|%)`)
)

func isDigit(c byte) bool { return c >= '0' && c <= '9' }

func isLetter(c byte) bool { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') }

// scanObjHeaders finds every "N G obj" header anywhere in raw (not only
// at line starts: a reader follows xref offsets, not lines). It stops
// after maxDefs+1 hits.
func scanObjHeaders(raw []byte, maxDefs int) []objDef {
	var out []objDef
	for i := 0; i < len(raw); {
		k := bytes.Index(raw[i:], []byte("obj"))
		if k < 0 {
			break
		}
		p := i + k
		i = p + 3
		if p+3 < len(raw) && (isLetter(raw[p+3]) || isDigit(raw[p+3]) || raw[p+3] == '_') {
			continue
		}
		j := p
		if j == 0 || !isPDFWhite(raw[j-1]) {
			continue
		}
		for j > 0 && isPDFWhite(raw[j-1]) {
			j--
		}
		genEnd := j
		for j > 0 && isDigit(raw[j-1]) && genEnd-j < 10 {
			j--
		}
		if j == genEnd || j == 0 || !isPDFWhite(raw[j-1]) {
			continue
		}
		for j > 0 && isPDFWhite(raw[j-1]) {
			j--
		}
		numEnd := j
		for j > 0 && isDigit(raw[j-1]) && numEnd-j < 10 {
			j--
		}
		if j == numEnd || (j > 0 && isDigit(raw[j-1])) {
			continue
		}
		n, err := strconv.Atoi(string(raw[j:numEnd]))
		if err != nil {
			continue
		}
		out = append(out, objDef{num: n, off: j})
		if len(out) > maxDefs {
			break
		}
	}
	return out
}

// scanKeyword returns the offsets of a keyword that is not preceded by a
// letter and is followed by whitespace (e.g. "xref", not "startxref").
func scanKeyword(raw []byte, kw string) []int {
	var out []int
	for i := 0; i < len(raw); {
		k := bytes.Index(raw[i:], []byte(kw))
		if k < 0 {
			break
		}
		p := i + k
		i = p + len(kw)
		if p > 0 && isLetter(raw[p-1]) {
			continue
		}
		if i < len(raw) && !isPDFWhite(raw[i]) {
			continue
		}
		out = append(out, p)
	}
	return out
}

// scanXRefNames returns the offsets of every /XRef or /XRefStm name: the
// marks of a cross-reference stream.
func scanXRefNames(raw []byte) []int {
	var out []int
	for i := 0; i < len(raw); {
		k := bytes.Index(raw[i:], []byte("/XRef"))
		if k < 0 {
			break
		}
		p := i + k
		i = p + len("/XRef")
		if i == len(raw) || isPDFWhite(raw[i]) || isPDFDelim(raw[i]) || bytes.HasPrefix(raw[i:], []byte("Stm")) {
			out = append(out, p)
		}
	}
	return out
}

type objDef struct{ num, off int }

type xrefEntry struct {
	num    int
	off    int64
	free   bool
	packed bool // a cross-reference stream's type 2 entry: lives in an object stream
	box    int  // packed: the number of that object stream
	index  int  // packed: the object's place in it
	at     int  // offset of the section's "xref" keyword, or of its stream object
}

type posRef struct{ at, val int }

// revIndex is built once per document and shared by every signature.
type revIndex struct {
	ctx       context.Context // the running validation: read stops with it
	lexed     int             // bytes read: see maxLexed
	tooBig    bool
	defs      []objDef      // every "N G obj" header, by offset
	byNum     map[int][]int // object number → header offsets, ascending; a compressed definition counts at its object stream's header
	sections  []int         // offsets of parsed xref tables
	isSection map[int]bool
	badXref   []int // offsets of xref tables that did not parse
	entries   []xrefEntry
	startxref []posRef // at → target offset
	roots     []posRef // at → catalog object number, by text scan
	infos     []posRef // at → document-info object number
	xrefStrm  []int
	dicts     map[int]*pdfValue // header offset → parsed dict (nil: not a dict)
	trailers  map[int]*pdfValue // section offset → its trailer, or stream dict; absent when unreadable
	ownTrail  map[int]bool      // offsets of the "trailer" keywords that close a section
	unread    map[int]bool      // header offsets of objects that did not parse

	// Object streams and their decode budget (objstreams.go). packed is
	// filled by indexObjectStreams, which every later-revision check runs
	// first; until then byNum holds only plain objects.
	packed     map[packKey]*packedObj
	firstRef   map[int]int // object number → offset of the first definition referencing it
	inflated   int
	packedDone bool
	packedErr  error

	// sigs are the document's signatures: a field added after signing may
	// paint on the page only when one of them signed it (coveredBySignature).
	sigs []signatureBlock
}

func (d *parsedDoc) revisions(ctx context.Context) *revIndex {
	if d.rev == nil {
		d.rev = buildRevIndex(ctx, d.Bytes)
		d.rev.sigs = d.Signatures
	}
	d.rev.ctx = ctx
	return d.rev
}

// read lexes one value, within the validation's deadline and the document's
// budget. Everything this file reads from the input goes through here, so an
// object reached from any loop stops with the rest: failing to read it fails
// the check.
func (ix *revIndex) read(lx *pdfLexer) (pdfValue, error) {
	if err := ix.ctx.Err(); err != nil {
		return pdfValue{}, err
	}
	if ix.lexed > maxLexed {
		return pdfValue{}, errTooMuchToRead
	}
	start := lx.i
	v, err := lx.value()
	ix.lexed += lx.i - start
	return v, err
}

func buildRevIndex(ctx context.Context, raw []byte) *revIndex {
	ix := &revIndex{ctx: ctx, byNum: map[int][]int{}, isSection: map[int]bool{}, dicts: map[int]*pdfValue{},
		packed: map[packKey]*packedObj{}, firstRef: map[int]int{},
		trailers: map[int]*pdfValue{}, ownTrail: map[int]bool{}, unread: map[int]bool{}}
	ix.defs = scanObjHeaders(raw, maxIndexedObjects)
	if len(ix.defs) > maxIndexedObjects {
		ix.tooBig = true
		return ix
	}
	for _, d := range ix.defs {
		ix.byNum[d.num] = append(ix.byNum[d.num], d.off)
	}
	for _, at := range scanKeyword(raw, "xref") {
		entries, trailerAt, ok := parseXrefSection(raw, at, maxXrefEntries-len(ix.entries))
		if !ok {
			ix.badXref = append(ix.badXref, at)
			continue
		}
		ix.sections = append(ix.sections, at)
		ix.isSection[at] = true
		ix.entries = append(ix.entries, entries...)
		ix.ownTrail[trailerAt] = true
		if t, err := ix.read(newLexer(raw, trailerAt+len("trailer"))); err == nil && t.kind == 'd' {
			ix.trailers[at] = &t
		}
	}
	for _, m := range startxrefRE.FindAllSubmatchIndex(raw, -1) {
		v, err := strconv.ParseInt(string(raw[m[2]:m[3]]), 10, 64)
		if err != nil || v > int64(len(raw)) {
			v = -1
		}
		ix.startxref = append(ix.startxref, posRef{at: m[0], val: int(v)})
	}
	for _, m := range rootRefRE2.FindAllSubmatchIndex(raw, -1) {
		n, err := strconv.Atoi(string(raw[m[2]:m[3]]))
		if err != nil {
			n = -1
		}
		ix.roots = append(ix.roots, posRef{at: m[0], val: n})
	}
	for _, m := range infoRefRE.FindAllSubmatchIndex(raw, -1) {
		if n, err := strconv.Atoi(string(raw[m[2]:m[3]])); err == nil {
			ix.infos = append(ix.infos, posRef{at: m[0], val: n})
		}
	}
	ix.xrefStrm = scanXRefNames(raw)
	ix.indexXrefStreams(raw)
	return ix
}

// parseXrefSection parses a classic cross-reference table starting at the
// "xref" keyword at offset at, up to its "trailer" keyword, and returns that
// keyword's offset.
func parseXrefSection(raw []byte, at, budget int) (entries []xrefEntry, trailerAt int, ok bool) {
	i := at + len("xref")
	var out []xrefEntry
	skip := func() {
		for i < len(raw) && isPDFWhite(raw[i]) {
			i++
		}
	}
	digits := func(exact int) (int64, bool) {
		j := i
		for j < len(raw) && raw[j] >= '0' && raw[j] <= '9' && (exact == 0 || j-i < exact) {
			j++
		}
		if j == i || (exact != 0 && j-i != exact) || j-i > 18 {
			return 0, false
		}
		v, err := strconv.ParseInt(string(raw[i:j]), 10, 64)
		i = j
		return v, err == nil
	}
	for {
		skip()
		if bytes.HasPrefix(raw[i:], []byte("trailer")) {
			return out, i, true
		}
		first, ok := digits(0)
		if !ok {
			return nil, 0, false
		}
		skip()
		count, ok := digits(0)
		if !ok || count > int64(budget-len(out)) {
			return nil, 0, false
		}
		for k := int64(0); k < count; k++ {
			skip()
			off, ok := digits(10)
			if !ok {
				return nil, 0, false
			}
			skip()
			if _, ok := digits(5); !ok {
				return nil, 0, false
			}
			skip()
			if i >= len(raw) || (raw[i] != 'n' && raw[i] != 'f') {
				return nil, 0, false
			}
			out = append(out, xrefEntry{num: int(first + k), off: off, free: raw[i] == 'f', at: at})
			i++
		}
	}
}

// lastDefBefore returns the offset of the last header of object num that
// starts before limit.
func (ix *revIndex) lastDefBefore(num, limit int) (int, bool) {
	offs := ix.byNum[num]
	k := sort.SearchInts(offs, limit)
	if k == 0 {
		return 0, false
	}
	return offs[k-1], true
}

// latestDict returns the object's last definition in the file as a dict.
func (ix *revIndex) latestDict(raw []byte, num int) *pdfValue {
	off, ok := ix.lastDefBefore(num, len(raw)+1)
	if !ok {
		return nil
	}
	return ix.dictAt(raw, num, off)
}

// headerAt reports whether an "num G obj" header starts at off.
func headerAt(raw []byte, off int64, num int) bool {
	if off < 0 || off >= int64(len(raw)) {
		return false
	}
	end := off + 48
	if end > int64(len(raw)) {
		end = int64(len(raw))
	}
	m := objHeadRE.FindSubmatch(raw[off:end])
	if m == nil {
		return false
	}
	n, err := strconv.Atoi(string(m[1]))
	return err == nil && n == num
}

// dictAt returns the definition of object num found at off in byNum, as a
// dictionary; nil when it is not one or does not parse.
func (ix *revIndex) dictAt(raw []byte, num, off int) *pdfValue {
	if p, ok := ix.packed[packKey{num, off}]; ok {
		return p.dict
	}
	if v, ok := ix.dicts[off]; ok {
		return v
	}
	var out *pdfValue
	if v, ok := ix.objAt(raw, off); ok && v.kind == 'd' {
		out = v
	}
	ix.dicts[off] = out
	return out
}

// readStreamSpan marks v as a stream when the `stream` keyword follows
// its dict at i, and records the object's span: the raw bytes from the
// end of its `N G obj` header (start) through `endstream`, with one
// leading and one trailing whitespace run trimmed. The span is known
// (spanOK) only when the stream is unambiguous (see landedStream); there
// is no fallback scan for `endstream`.
func readStreamSpan(raw []byte, start, i int, v *pdfValue) {
	isStream, body, end, ok := landedStream(raw, i, v)
	if !isStream {
		return
	}
	v.stream = true
	if ok {
		v.body = body
		v.span, v.spanOK = bytes.TrimFunc(raw[start:end], isPDFWhiteRune), true
	}
}

func isPDFWhiteRune(r rune) bool { return r < 0x80 && isPDFWhite(byte(r)) } // #nosec G115 -- guarded by r < 0x80

// landedStream locates the body of the stream whose dict v ends at i.
// isStream reports whether the `stream` keyword follows. ok is true only
// when /Length is a direct non-negative integer and the body it delimits
// is followed (after whitespace) by `endstream` and then `endobj`; end is
// the offset just past `endstream`. An indirect, missing or non-landing
// /Length is ambiguous: readers that honor /Length and readers that scan
// for `endstream` can see different bodies, so callers must fail closed.
func landedStream(raw []byte, i int, v *pdfValue) (isStream bool, body []byte, end int, ok bool) {
	lx := &pdfLexer{b: raw, i: i, limit: len(raw)}
	lx.skipWS() // comments too: a reader's tokenizer takes those between the dict and the keyword
	i = lx.i
	if !bytes.HasPrefix(raw[i:], []byte("stream")) {
		return false, nil, 0, false
	}
	p := i + len("stream")
	if bytes.HasPrefix(raw[p:], []byte("\r\n")) {
		p += 2
	} else if p < len(raw) && (raw[p] == '\n' || raw[p] == '\r') {
		p++
	}
	n, has := intOf(v.dict["/Length"])
	if !has || n > len(raw)-p {
		return true, nil, 0, false
	}
	q := p + n
	for q < len(raw) && isPDFWhite(raw[q]) {
		q++
	}
	if !bytes.HasPrefix(raw[q:], []byte("endstream")) {
		return true, nil, 0, false
	}
	end = q + len("endstream")
	e := end
	for e < len(raw) && isPDFWhite(raw[e]) {
		e++
	}
	if !bytes.HasPrefix(raw[e:], []byte("endobj")) {
		return true, nil, 0, false
	}
	return true, raw[p : p+n], end, true
}

// revCtx names the objects the revision before `from` references from
// the places where a later update may legitimately change them.
//
// That revision may be attacker-authored (the shadow-attack model: the
// attacker prepares the document the victim signs), so nothing recorded
// here may by itself permit rewriting a stream or an arbitrary dict. The
// rules that use it also check the object's own shape (see
// redefinitionAllowed).
type revCtx struct {
	root     int
	acroForm int
	dssDict  map[int]bool
	vriMap   map[int]bool // the /DSS /VRI dict (keyed by signature hash)
	vriEntry map[int]bool // its per-signature entries
	dssData  map[int]bool // /Certs /OCSPs /CRLs (and VRI /Cert /OCSP /CRL /TS); never rewritable
	info     map[int]bool
}

func newRevCtx(root int) *revCtx {
	return &revCtx{root: root, acroForm: -1, dssDict: map[int]bool{}, vriMap: map[int]bool{},
		vriEntry: map[int]bool{}, dssData: map[int]bool{}, info: map[int]bool{}}
}

// isDSSMaterial reports whether the revision before the update already
// referenced r from its /DSS.
func (rc *revCtx) isDSSMaterial(r int) bool {
	return rc.dssDict[r] || rc.vriMap[r] || rc.vriEntry[r] || rc.dssData[r]
}

func (ix *revIndex) buildRevCtx(raw []byte, root, from int) *revCtx {
	rc := newRevCtx(root)
	for _, r := range ix.infos {
		if r.at < from {
			rc.info[r.val] = true
		}
	}
	prior := ix.resolveDict(raw, pdfValue{kind: 'r', ref: root}, from)
	if prior != nil {
		if v := prior.dict["/AcroForm"]; v.kind == 'r' {
			rc.acroForm = v.ref
		}
		// Only the catalog in force before the update says what is DSS
		// material. The latest catalog is the update's own: letting it
		// widen the set would let the update name any signed object as a
		// certificate and then rewrite it. DSS material an update adds is
		// made of new objects and needs no redefinition allowance.
		ix.collectDSS(raw, prior, from, rc)
	}
	return rc
}

// collectDSS records the /DSS dict a catalog names and the validation
// material it references.
func (ix *revIndex) collectDSS(raw []byte, cat *pdfValue, limit int, rc *revCtx) {
	v := cat.dict["/DSS"]
	if v.kind == 'r' {
		rc.dssDict[v.ref] = true
	}
	dss := ix.resolveDict(raw, v, limit)
	if dss == nil {
		return
	}
	addRefs := func(d *pdfValue, keys ...string) {
		for _, k := range keys {
			e := d.dict[k]
			if e.kind == 'r' {
				rc.dssData[e.ref] = true
			}
			if refs, ok := refsOf(e); ok {
				for _, r := range refs {
					rc.dssData[r] = true
				}
			}
		}
	}
	addRefs(dss, "/Certs", "/OCSPs", "/CRLs")
	vv := dss.dict["/VRI"]
	if vv.kind == 'r' {
		rc.vriMap[vv.ref] = true
	}
	vri := ix.resolveDict(raw, vv, limit)
	if vri == nil {
		return
	}
	for _, e := range vri.dict {
		if e.kind == 'r' {
			rc.vriEntry[e.ref] = true
		}
		if d := ix.resolveDict(raw, e, limit); d != nil {
			addRefs(d, "/Cert", "/OCSP", "/CRL", "/TS")
		}
	}
}

// dssRefsAllowed checks every /DSS the update puts in force (through a
// catalog it writes, or by redefining the DSS dictionaries): each object
// it reaches must be new in the update, or already be DSS material of the
// catalog in force before it (DSS reuses known certificate, OCSP and CRL
// objects when it writes a new /DSS). Pointing a /DSS at any other signed
// object is refused, whether or not that object is rewritten.
func (ix *revIndex) dssRefsAllowed(ctx context.Context, raw []byte, rc *revCtx, root, from int) error {
	var cats []*pdfValue
	for _, off := range ix.byNum[root] {
		if off >= from {
			if d := ix.dictAt(raw, root, off); d != nil {
				cats = append(cats, d)
			}
		}
	}
	if d := ix.latestDict(raw, root); d != nil {
		cats = append(cats, d)
	}
	for _, cat := range cats {
		if err := ctx.Err(); err != nil {
			return err
		}
		reach := newRevCtx(root)
		ix.collectDSS(raw, cat, len(raw)+1, reach)
		var bad []int
		for _, set := range []map[int]bool{reach.dssDict, reach.vriMap, reach.vriEntry, reach.dssData} {
			for r := range set {
				if rc.isDSSMaterial(r) {
					continue
				}
				if _, existed := ix.lastDefBefore(r, from); existed {
					bad = append(bad, r)
				}
			}
		}
		if len(bad) > 0 {
			sort.Ints(bad)
			return fmt.Errorf("later /DSS references signed object %d", bad[0])
		}
	}
	return nil
}

// laterRevisionsAllowed reports nil when raw[from:] consists only of
// incremental updates that add signatures, timestamps or validation
// material; otherwise an error naming the first offending change.
func laterRevisionsAllowed(ctx context.Context, doc *parsedDoc, from int) error {
	raw := doc.Bytes
	if from >= len(raw) {
		return nil
	}
	ix := doc.revisions(ctx)
	if ix.tooBig {
		return errors.New("too many objects to check the later revisions")
	}
	trimmed := bytes.TrimRight(raw, "\x00\t\n\f\r ")
	if !bytes.HasSuffix(trimmed, []byte("%%EOF")) || len(trimmed)-len("%%EOF") < from {
		return errors.New("appended bytes are not a complete incremental update")
	}
	if err := ix.indexObjectStreams(ctx, raw); err != nil {
		return err
	}
	if err := ix.tailStructureAllowed(ctx, raw, from); err != nil {
		return err
	}
	for _, p := range ix.badXref {
		if p >= from {
			return errors.New("later revision has a malformed xref table")
		}
	}
	sections := 0
	for _, p := range ix.sections {
		if p >= from {
			sections++
		}
	}
	if sections == 0 {
		return errors.New("appended bytes contain no xref table")
	}
	for _, s := range ix.startxref {
		if s.at >= from && !ix.isSection[s.val] {
			return errors.New("later startxref does not point at an xref table")
		}
	}

	sx, err := ix.readSignedXref(raw, from)
	if err != nil {
		return err
	}
	if err := ix.tailChainAllowed(raw, from, sections, sx); err != nil {
		return err
	}
	root := sx.root
	for _, r := range ix.roots {
		if r.at >= from && r.val != root {
			return fmt.Errorf("later revision replaces the catalog (object %d → %d)", root, r.val)
		}
	}

	type def struct{ num, off int }
	var tail []def
	for _, e := range ix.entries {
		if e.at < from || e.num == 0 {
			continue
		}
		if e.free {
			if _, existed := ix.lastDefBefore(e.num, from); existed {
				return fmt.Errorf("later revision deletes object %d", e.num)
			}
			continue
		}
		if e.packed {
			return fmt.Errorf("later revision places object %d in an object stream", e.num)
		}
		if e.off < int64(from) || !headerAt(raw, e.off, e.num) {
			return fmt.Errorf("later xref entry for object %d does not point at it inside the update", e.num)
		}
		tail = append(tail, def{e.num, int(e.off)})
	}
	for k := sort.Search(len(ix.defs), func(i int) bool { return ix.defs[i].off >= from }); k < len(ix.defs); k++ {
		tail = append(tail, def{ix.defs[k].num, ix.defs[k].off})
	}
	rc := ix.buildRevCtx(raw, root, from)
	if err := ix.dssRefsAllowed(ctx, raw, rc, root, from); err != nil {
		return err
	}
	// A visible signature field added unsigned is its own verdict, reported
	// only when nothing else changed: the walk goes on, and any other change
	// it finds is returned instead.
	var overlay error
	seen := map[int]bool{}
	for _, d := range tail {
		if seen[d.off] {
			continue
		}
		seen[d.off] = true
		if err := ctx.Err(); err != nil {
			return err
		}
		prevOff, existed := ix.lastDefBefore(d.num, from)
		if !existed {
			if at, seen := ix.firstRef[d.num]; seen && at < from {
				return fmt.Errorf("later revision defines object %d, which the signed revision already references", d.num)
			}
			continue // a new object
		}
		if at, listed := sx.where[d.num]; !listed || at != prevOff {
			return fmt.Errorf("later revision redefines object %d, and the signed cross-reference does not name its last definition", d.num)
		}
		if err := ix.redefinitionAllowed(raw, rc, d.num, prevOff, d.off, from); err != nil {
			if errors.Is(err, errVisibleFieldAdded) {
				overlay = cmpOr(overlay, err)
				continue
			}
			return err
		}
	}
	return overlay
}

// cmpOr returns the first non-nil error.
func cmpOr(a, b error) error {
	if a != nil {
		return a
	}
	return b
}

// signedXref is what a reader resolved in the signed revision.
type signedXref struct {
	head  int         // the section its last startxref names
	root  int         // the catalog that section's trailer names
	size  int         // that trailer's /Size
	where map[int]int // object number → header offset in force; a compressed object's is its object stream's
}

// readSignedXref walks the cross-reference chain in force before from and
// resolves every in-use entry, or says why it cannot.
func (ix *revIndex) readSignedXref(raw []byte, from int) (*signedXref, error) {
	sx := &signedXref{head: -1, where: map[int]int{}}
	for _, s := range ix.startxref {
		if s.at < from {
			sx.head = s.val
		}
	}
	chain, err := ix.signedChain(sx.head, from)
	if err != nil {
		return nil, err
	}
	trailer := ix.trailers[sx.head]
	r := trailer.dict["/Root"]
	if r.kind != 'r' {
		return nil, errors.New("no catalog reference before the later revisions")
	}
	sx.root = r.ref
	sx.size, _ = intOf(trailer.dict["/Size"])
	inForce := ix.entriesInForce(chain)
	for num, e := range inForce {
		if err := ix.ctx.Err(); err != nil {
			return nil, err
		}
		// A reader takes an in-use entry at offset 0 for a free one.
		if e.free || num == 0 || (!e.packed && e.off == 0) {
			continue
		}
		at, err := ix.resolveEntry(raw, e, inForce)
		if err != nil {
			return nil, err
		}
		sx.where[num] = at
	}
	return sx, nil
}

// signedChain returns the sections a reader consults from head, in its order:
// each section, then its /XRefStm, then its /Prev (ISO 32000-1 7.5.8.4). A
// section reached twice is skipped, as a reader does.
func (ix *revIndex) signedChain(head, from int) ([]int, error) {
	var chain []int
	seen := map[int]bool{}
	for queue := []int{head}; len(queue) > 0; queue = queue[1:] {
		at := queue[0]
		if seen[at] {
			continue
		}
		seen[at] = true
		t := ix.trailers[at]
		if at >= from || t == nil {
			return nil, fmt.Errorf("the signed revision's cross-reference at %d cannot be read", at)
		}
		chain = append(chain, at)
		for _, key := range []string{"/XRefStm", "/Prev"} {
			v, has := t.dict[key]
			if !has {
				continue
			}
			n, ok := intOf(v)
			if !ok {
				return nil, fmt.Errorf("the signed revision's cross-reference at %d has an unreadable %s", at, key)
			}
			queue = append(queue, n)
		}
	}
	return chain, nil
}

// entriesInForce keeps, for each object, the entry a reader meets first.
func (ix *revIndex) entriesInForce(chain []int) map[int]xrefEntry {
	rank := make(map[int]int, len(chain))
	for i, at := range chain {
		rank[at] = i
	}
	inForce := map[int]xrefEntry{}
	for _, e := range ix.entries {
		r, onChain := rank[e.at]
		if !onChain {
			continue
		}
		if have, ok := inForce[e.num]; !ok || r < rank[have.at] {
			inForce[e.num] = e
		}
	}
	return inForce
}

// resolveEntry returns the header offset of what e names. A compressed object
// is matched by its place in the stream as well as its number: a reader goes
// by the place the entry gives and does not compare the number.
func (ix *revIndex) resolveEntry(raw []byte, e xrefEntry, inForce map[int]xrefEntry) (int, error) {
	if !e.packed {
		at, ok := ix.defAt(raw, e.off, e.num)
		if !ok {
			return 0, fmt.Errorf("signed object %d cannot be read where the cross-reference puts it", e.num)
		}
		return at, nil
	}
	box, inUse := inForce[e.box]
	if !inUse || box.free || box.packed {
		return 0, fmt.Errorf("signed object %d names object stream %d, which is not in use", e.num, e.box)
	}
	at, ok := ix.defAt(raw, box.off, e.box)
	if !ok {
		return 0, fmt.Errorf("signed object %d lives in object stream %d, which cannot be read", e.num, e.box)
	}
	if p := ix.packed[packKey{e.num, at}]; p == nil || p.index != e.index || p.unread {
		return 0, fmt.Errorf("signed object %d cannot be read at place %d of object stream %d", e.num, e.index, e.box)
	}
	return at, nil
}

// defAt returns the header an entry's offset lands on, past any white space
// the writer left before it; false unless that is a readable definition of num.
func (ix *revIndex) defAt(raw []byte, off int64, num int) (int, bool) {
	if off <= 0 || off >= int64(len(raw)) {
		return 0, false
	}
	at := int(off)
	for at < len(raw) && isPDFWhite(raw[at]) {
		at++
	}
	k := sort.Search(len(ix.defs), func(i int) bool { return ix.defs[i].off >= at })
	if k == len(ix.defs) || ix.defs[k].off != at || ix.defs[k].num != num || ix.unread[at] {
		return 0, false
	}
	return at, true
}

// tailChainAllowed checks the update's trailers. A startxref is what a reader
// follows, so each one must name a section of the update that continues the
// chain, and nothing may stand beside that chain: a section no startxref
// reaches, a startxref too odd for the scan to read, or a trailer no section
// owns, which a reader recovering a damaged file would still pick up.
func (ix *revIndex) tailChainAllowed(raw []byte, from, sections int, sx *signedXref) error {
	prev, size, reached := sx.head, sx.size, 0
	for _, s := range ix.startxref {
		if s.at < from {
			continue
		}
		t := ix.trailers[s.val]
		if s.val < from || t == nil {
			return errors.New("later startxref does not name a readable section of the update")
		}
		if err := trailerAllowed(t, sx.root, prev, size); err != nil {
			return err
		}
		prev = s.val
		size, _ = intOf(t.dict["/Size"])
		reached++
	}
	if reached != sections || bytes.Count(raw[from:], []byte("startxref")) != reached {
		return errors.New("later revision has a cross-reference section no startxref reaches")
	}
	for _, m := range trailerRE.FindAllIndex(raw[from:], -1) {
		if !ix.ownTrail[from+m[0]] {
			return errors.New("later revision has a trailer that closes no cross-reference section")
		}
	}
	return nil
}

// trailerAllowed checks one trailer of an update (or a cross-reference
// stream's dict, which is one) by its parsed keys, so a name escape cannot
// slip past. /Encrypt would decrypt the signed bytes into something else.
func trailerAllowed(t *pdfValue, root, prev, size int) error {
	if r := t.dict["/Root"]; r.kind != 'r' || r.ref != root {
		return fmt.Errorf("later revision replaces the catalog (object %d → %q)", root, r.canon)
	}
	if _, has := t.dict["/XRefStm"]; has {
		return errors.New("later revision uses a hybrid cross-reference")
	}
	if _, has := t.dict["/Encrypt"]; has {
		return errors.New("later revision encrypts the document")
	}
	if p, ok := intOf(t.dict["/Prev"]); !ok || p != prev {
		return fmt.Errorf("later revision does not chain to the section at %d", prev)
	}
	if n, ok := intOf(t.dict["/Size"]); !ok || n < size {
		return errors.New("later revision shrinks the object table")
	}
	return nil
}

// redefinitionAllowed checks one object that a later revision redefines.
// Which rule applies is decided by where the previous revision references
// the object (rc), not by the keys the object carries.
func (ix *revIndex) redefinitionAllowed(raw []byte, rc *revCtx, num, prevOff, curOff, from int) error {
	prev, cur := ix.dictAt(raw, num, prevOff), ix.dictAt(raw, num, curOff)
	if prev == nil || cur == nil {
		return fmt.Errorf("later revision rewrites object %d", num)
	}
	pt, ct := prev.nameOf("/Type"), cur.nameOf("/Type")
	if prev.stream || cur.stream {
		// No allowance covers a stream, whatever references it: DSS
		// material is append-only and XMP updates are new objects (the
		// catalog's /Metadata may be re-pointed). A stream may only be
		// re-emitted byte-identical over its whole object span (dict,
		// `stream`, body, `endstream`), and only when both definitions
		// have a direct /Length that lands on `endstream`: otherwise
		// readers disagree on where the body ends, and identical bytes can
		// hide operators behind a fake `endstream`.
		if !prev.stream || !cur.stream {
			return fmt.Errorf("later revision rewrites stream object %d", num)
		}
		if !prev.spanOK || !cur.spanOK {
			return fmt.Errorf("later revision re-emits stream object %d whose /Length does not land on endstream", num)
		}
		if !bytes.Equal(prev.span, cur.span) {
			return fmt.Errorf("later revision rewrites stream object %d", num)
		}
		return nil
	}
	switch {
	case num == rc.root:
		if pt != "/Catalog" || ct != "/Catalog" {
			return errors.New("later revision rewrites the catalog")
		}
		if !equalExcept(prev, cur, "/AcroForm", "/DSS", "/Extensions", "/Version", "/Metadata") {
			return errors.New("later revision changes the catalog beyond /AcroForm and /DSS")
		}
		return ix.acroFormValueAllowed(raw, prev.dict["/AcroForm"], cur.dict["/AcroForm"], from)
	case num == rc.acroForm:
		return ix.acroFormAllowed(raw, prev, cur)
	case isSigField(prev):
		if !isSigField(cur) {
			return fmt.Errorf("later revision turns signature field %d into something else", num)
		}
		if _, signed := prev.dict["/V"]; signed && !equalExcept(prev, cur) {
			// A signed field may only be re-emitted unchanged: a new
			// /AP, /Rect or /F would paint over the signed page.
			return fmt.Errorf("later revision changes signed field %d", num)
		}
		// Not signed yet: the keys signing writes (PDFBox writes these), no
		// others. /FT /Sig is the author's to put on any dict, a page or a
		// page tree included, so it may not allow more than that.
		if !equalExcept(prev, cur, "/V", "/AP", "/Rect", "/F", "/P") {
			return fmt.Errorf("later revision changes signature field %d beyond signing it", num)
		}
		// Those keys may change only to sign the field: painting it unsigned
		// is the overlay (S-12 follow-up, owner decision 6).
		if !equalExcept(prev, cur) && ix.paints(raw, cur) && !ix.coveredBySignature(raw, ix.fieldValue(raw, cur), curOff) {
			return fmt.Errorf("%w: signature field %d now paints on the page unsigned", errVisibleFieldAdded, num)
		}
		return nil
	case pt == "/Page" && ct == "/Page":
		if !equalExcept(prev, cur, "/Annots") {
			return fmt.Errorf("later revision changes page object %d beyond /Annots", num)
		}
		return ix.listGrowsWithSigFields(raw, prev.dict["/Annots"], cur.dict["/Annots"], "/Annots")
	case rc.dssDict[num]:
		if err := ix.appendOnly(rc, prev, cur, isDSSKey, dssArrayKeys, "/DSS", from); err != nil {
			return fmt.Errorf("later revision changes /DSS object %d: %w", num, err)
		}
		return nil
	case rc.vriMap[num]:
		if err := ix.appendOnly(rc, prev, cur, isVRIMapKey, nil, "/VRI", from); err != nil {
			return fmt.Errorf("later revision changes /VRI object %d: %w", num, err)
		}
		return nil
	case rc.vriEntry[num]:
		if err := ix.appendOnly(rc, prev, cur, isVRIEntryKey, vriArrayKeys, "/VRI", from); err != nil {
			return fmt.Errorf("later revision changes VRI entry %d: %w", num, err)
		}
		return nil
	case rc.info[num] && isInfo(prev) && isInfo(cur):
		return nil
	}
	return fmt.Errorf("later revision rewrites object %d", num)
}

var (
	dssArrayKeys = map[string]bool{"/Certs": true, "/OCSPs": true, "/CRLs": true}
	vriArrayKeys = map[string]bool{"/Cert": true, "/OCSP": true, "/CRL": true}
)

func isDSSKey(k string) bool      { return k == "/Type" || k == "/VRI" || dssArrayKeys[k] }
func isVRIMapKey(k string) bool   { return k == "/Type" || vriKeyRE.MatchString(k) }
func isVRIEntryKey(k string) bool { return k == "/Type" || k == "/TS" || k == "/TU" || vriArrayKeys[k] }

// appendOnly allows a redefined DSS-shaped dict (the /DSS, its /VRI map,
// or a VRI entry) to change only by growing. Both definitions must carry
// only keys keyOK accepts and a /Type of typ (or none). Nothing may be
// removed or changed; an array in arrays may gain references, and a new
// key may be added, only when every object it references is new in the
// update or already DSS material of the signed /DSS (DSS reuses known
// certificate, OCSP and CRL objects when it extends to B-LTA; the same
// exception dssRefsAllowed makes). Reusing an object grants nothing: no
// rule lets a stream, or a dict that is not DSS-shaped, be rewritten.
// Because the previous definition's own shape is checked, a catalog that
// names some other dict as its /DSS gains nothing.
func (ix *revIndex) appendOnly(rc *revCtx, prev, cur *pdfValue, keyOK func(string) bool, arrays map[string]bool, typ string, from int) error {
	for _, d := range []*pdfValue{prev, cur} {
		for k := range d.dict {
			if !keyOK(k) {
				return fmt.Errorf("key %s is not allowed", k)
			}
		}
		if t := d.nameOf("/Type"); t != "" && t != typ {
			return fmt.Errorf("/Type %s, want %s", t, typ)
		}
	}
	for k := range prev.dict {
		if _, ok := cur.dict[k]; !ok {
			return fmt.Errorf("removes %s", k)
		}
	}
	for k, cv := range cur.dict {
		pv, had := prev.dict[k]
		switch {
		case k == "/Type" || (had && pv.canon == cv.canon):
			continue
		case arrays[k] && cv.kind == 'a' && (!had || pv.kind == 'a'):
			pr, ok1 := refsOf(pv)
			cr, ok2 := refsOf(cv)
			if !ok1 || !ok2 {
				return fmt.Errorf("%s is not an array of references", k)
			}
			kept := map[int]bool{}
			for _, r := range cr {
				kept[r] = true
			}
			for _, r := range pr {
				if !kept[r] {
					return fmt.Errorf("%s drops object %d", k, r)
				}
				delete(kept, r)
			}
			for r := range kept {
				if !ix.isNew(r, from) && !rc.isDSSMaterial(r) {
					return fmt.Errorf("%s gains signed object %d", k, r)
				}
			}
		case !had && ix.refsNewOrDSS(rc, cv, from):
			continue
		default:
			return fmt.Errorf("changes %s", k)
		}
	}
	return nil
}

// isNew reports whether object r has no definition before from.
func (ix *revIndex) isNew(r, from int) bool {
	_, existed := ix.lastDefBefore(r, from)
	return !existed
}

// refsNewOrDSS reports whether every reference inside v names an object
// that is new in the update or already DSS material of the signed /DSS.
func (ix *revIndex) refsNewOrDSS(rc *revCtx, v pdfValue, from int) bool { //nolint:gocritic // hugeParam: callers pass non-addressable map entries (dict[key]); value semantics keep the revision checker free of aliasing
	switch v.kind {
	case 'r':
		return ix.isNew(v.ref, from) || rc.isDSSMaterial(v.ref)
	case 'a':
		for _, it := range v.items {
			if !ix.refsNewOrDSS(rc, it, from) {
				return false
			}
		}
	case 'd':
		for _, it := range v.dict {
			if !ix.refsNewOrDSS(rc, it, from) {
				return false
			}
		}
	}
	return true
}

func (ix *revIndex) acroFormValueAllowed(raw []byte, pv, cv pdfValue, from int) error { //nolint:gocritic // hugeParam: callers pass non-addressable map entries (dict[key]); value semantics keep the revision checker free of aliasing
	if pv.kind == 0 && cv.kind == 0 {
		return nil
	}
	if pv.kind != 0 && pv.canon == cv.canon {
		return nil // unchanged (a referenced AcroForm object is checked on its own)
	}
	if cv.kind == 0 {
		return errors.New("later revision removes the AcroForm")
	}
	prev := &pdfValue{kind: 'd', dict: map[string]pdfValue{}}
	if pv.kind != 0 {
		prev = ix.resolveDict(raw, pv, from)
	}
	cur := ix.resolveDict(raw, cv, len(raw)+1)
	if prev == nil || cur == nil {
		return errors.New("later revision has an unreadable AcroForm")
	}
	return ix.acroFormAllowed(raw, prev, cur)
}

func (ix *revIndex) acroFormAllowed(raw []byte, prev, cur *pdfValue) error {
	if !equalExcept(prev, cur, "/Fields", "/SigFlags") {
		return errors.New("later revision changes the AcroForm beyond /Fields and /SigFlags")
	}
	return ix.listGrowsWithSigFields(raw, prev.dict["/Fields"], cur.dict["/Fields"], "/Fields")
}

// resolveDict returns an inline dict, or the last definition before limit
// of a referenced one.
func (ix *revIndex) resolveDict(raw []byte, v pdfValue, limit int) *pdfValue { //nolint:gocritic // hugeParam: callers pass non-addressable map entries (dict[key]); value semantics keep the revision checker free of aliasing
	switch v.kind {
	case 'd':
		return &v
	case 'r':
		off, ok := ix.lastDefBefore(v.ref, limit)
		if !ok {
			return nil
		}
		return ix.dictAt(raw, v.ref, off)
	}
	return nil
}

// listGrowsWithSigFields checks an /Annots or /Fields array: nothing
// removed, and everything added is a signature field or its widget.
func (ix *revIndex) listGrowsWithSigFields(raw []byte, pv, cv pdfValue, key string) error { //nolint:gocritic // hugeParam: callers pass non-addressable map entries (dict[key]); value semantics keep the revision checker free of aliasing
	if pv.kind != 0 && pv.canon == cv.canon {
		return nil
	}
	prev, ok := refsOf(pv)
	if !ok {
		return fmt.Errorf("later revision changes an indirect %s array", key)
	}
	cur, ok := refsOf(cv)
	if !ok {
		return fmt.Errorf("later revision writes an unreadable %s array", key)
	}
	have := map[int]bool{}
	for _, r := range cur {
		have[r] = true
	}
	was := map[int]bool{}
	for _, r := range prev {
		if !have[r] {
			return fmt.Errorf("later revision removes object %d from %s", r, key)
		}
		was[r] = true
	}
	// Every added entry is checked for the hard refusals first; a visible
	// unsigned one (the overlay) is returned only when none applies.
	var overlay error
	for _, r := range cur {
		if was[r] {
			continue
		}
		off, d := ix.latestDef(raw, r)
		if d == nil {
			return fmt.Errorf("later revision adds unreadable object %d to %s", r, key)
		}
		if !isSigField(d) && !ix.isSigWidget(raw, d) {
			return fmt.Errorf("later revision adds non-signature object %d to %s", r, key)
		}
		if overlay == nil && ix.paints(raw, d) && !ix.coveredBySignature(raw, ix.fieldValue(raw, d), off) {
			overlay = fmt.Errorf("%w: object %d added to %s", errVisibleFieldAdded, r, key)
		}
	}
	return overlay
}

// errVisibleFieldAdded is the one later-revision change the report names on
// its own: a signature field (or a widget of one) that paints on the page,
// added or given its appearance after signing, which no later signature
// signed. Anything can be drawn in such an appearance, over the signed page,
// so it is never intact; but nothing else changed, and the report says
// exactly that ("visible_field_added_after_signing").
var errVisibleFieldAdded = errors.New("a visible signature field was added after signing")

// isSigWidget reports whether d is a widget annotation whose parent is a
// signature field.
func (ix *revIndex) isSigWidget(raw []byte, d *pdfValue) bool {
	if d.nameOf("/Subtype") != "/Widget" {
		return false
	}
	p, ok := d.dict["/Parent"]
	if !ok || p.kind != 'r' {
		return false
	}
	return isSigField(ix.latestDict(raw, p.ref))
}

// latestDef returns the offset and dict of an object's last definition.
func (ix *revIndex) latestDef(raw []byte, num int) (int, *pdfValue) {
	off, ok := ix.lastDefBefore(num, len(raw)+1)
	if !ok {
		return 0, nil
	}
	return off, ix.dictAt(raw, num, off)
}

// paints reports whether a field or widget draws on the page: it has an
// appearance that draws something, and its rectangle is not provably empty.
// An absent or unreadable /Rect counts as painting, and so does a hidden
// flag: a later update may clear the flag, and viewers differ on honouring
// it.
func (ix *revIndex) paints(raw []byte, d *pdfValue) bool {
	ap, ok := d.dict["/AP"]
	if !ok || (ap.kind == 'k' && ap.canon == "null") {
		return false
	}
	return !emptyRect(d.dict["/Rect"]) && !ix.blankAppearance(raw, ap)
}

// blankAppearance reports whether an /AP dictionary provably draws nothing:
// every appearance in it (normal, rollover, down; a stream, or a dictionary
// of appearance states) is a stream whose body is only white space, with a
// /Length that lands on endstream. Anything else, a filter on the body
// included, counts as drawing: the check fails closed.
func (ix *revIndex) blankAppearance(raw []byte, ap pdfValue) bool { //nolint:gocritic // hugeParam: callers pass non-addressable map entries (dict[key])
	d := ix.resolveDict(raw, ap, len(raw)+1)
	if d == nil || len(d.dict) == 0 {
		return false
	}
	blankStream := func(v pdfValue) bool {
		if v.kind != 'r' {
			return false
		}
		_, s := ix.latestDef(raw, v.ref)
		return s != nil && s.stream && s.spanOK && len(bytes.TrimFunc(s.body, isPDFWhiteRune)) == 0
	}
	for _, v := range d.dict {
		if blankStream(v) {
			continue
		}
		states := ix.resolveDict(raw, v, len(raw)+1)
		if states == nil || states.stream || len(states.dict) == 0 {
			return false
		}
		for _, sv := range states.dict {
			if !blankStream(sv) {
				return false
			}
		}
	}
	return true
}

// emptyRect reports whether v is a direct [x1 y1 x2 y2] with no area.
func emptyRect(v pdfValue) bool { //nolint:gocritic // hugeParam: callers pass non-addressable map entries (dict[key])
	if v.kind != 'a' || len(v.items) != 4 {
		return false
	}
	var n [4]float64
	for i, it := range v.items {
		f, err := strconv.ParseFloat(it.canon, 64)
		if it.kind != 'N' || err != nil {
			return false
		}
		n[i] = f
	}
	return n[0] == n[2] || n[1] == n[3]
}

// fieldValue returns a field's /V, or for a widget (or kid field) without
// one, its parent's: the value is inherited down the field tree.
func (ix *revIndex) fieldValue(raw []byte, d *pdfValue) pdfValue {
	if v, ok := d.dict["/V"]; ok {
		return v
	}
	if p, ok := d.dict["/Parent"]; ok && p.kind == 'r' {
		if parent := ix.latestDict(raw, p.ref); parent != nil {
			return parent.dict["/V"]
		}
	}
	return pdfValue{}
}

// coveredBySignature reports whether v, a field's value, is a signature of
// this document whose signed range contains the definition at off: then that
// signer signed the field's appearance, and the field is a later signature,
// not an overlay. The value must be a /Type /Sig dictionary, so the verifier
// found and checks it as a signature of its own, and its /ByteRange must be
// one of those signatures', with the gap exactly its /Contents.
func (ix *revIndex) coveredBySignature(raw []byte, v pdfValue, off int) bool { //nolint:gocritic // hugeParam: callers pass non-addressable map entries (dict[key])
	sig := ix.resolveDict(raw, v, len(raw)+1)
	if sig == nil || sig.nameOf("/Type") != "/Sig" {
		return false
	}
	br, ok := byteRangeOf(sig.dict["/ByteRange"])
	if !ok {
		return false
	}
	at := int64(off)
	for i := range ix.sigs {
		s := &ix.sigs[i]
		if s.Unreadable != nil || s.ByteRange != br || !gapIsContents(raw, s) {
			continue
		}
		if at < br[1] || (at >= br[2] && at < br[2]+br[3]) {
			return true
		}
	}
	return false
}

// byteRangeOf reads a direct /ByteRange array of four integers.
func byteRangeOf(v pdfValue) ([4]int64, bool) { //nolint:gocritic // hugeParam: callers pass non-addressable map entries (dict[key])
	var br [4]int64
	if v.kind != 'a' || len(v.items) != 4 {
		return br, false
	}
	for i, it := range v.items {
		n, ok := intOf(it)
		if !ok {
			return br, false
		}
		br[i] = int64(n)
	}
	return br, true
}

// refsOf returns the object numbers of an absent value or an array of
// references; ok=false for anything else.
func refsOf(v pdfValue) ([]int, bool) { //nolint:gocritic // hugeParam: callers pass non-addressable map entries (dict[key]); value semantics keep the revision checker free of aliasing
	switch v.kind {
	case 0:
		return nil, true
	case 'a':
		out := make([]int, 0, len(v.items))
		for _, it := range v.items {
			if it.kind != 'r' {
				return nil, false
			}
			out = append(out, it.ref)
		}
		return out, true
	}
	return nil, false
}

func isSigField(d *pdfValue) bool { return d != nil && d.nameOf("/FT") == "/Sig" }

var vriKeyRE = regexp.MustCompile(`^/[0-9A-Fa-f]{40}$`)

var infoKeys = map[string]bool{
	"/Title": true, "/Author": true, "/Subject": true, "/Keywords": true, "/Creator": true,
	"/Producer": true, "/CreationDate": true, "/ModDate": true, "/Trapped": true,
}

func isInfo(d *pdfValue) bool {
	if len(d.dict) == 0 {
		return false
	}
	for k := range d.dict {
		if !infoKeys[k] {
			return false
		}
	}
	return true
}

// equalExcept compares two dicts key by key, ignoring the listed keys.
func equalExcept(a, b *pdfValue, ignore ...string) bool {
	skip := map[string]bool{}
	for _, k := range ignore {
		skip[k] = true
	}
	for k, v := range a.dict {
		if !skip[k] && b.dict[k].canon != v.canon {
			return false
		}
	}
	for k := range b.dict {
		if _, ok := a.dict[k]; !ok && !skip[k] {
			return false
		}
	}
	return true
}

// ----- a minimal PDF object reader ---------------------------------

// pdfValue is a parsed PDF object with a canonical text form that is
// independent of whitespace, number spelling, name escapes and string
// encoding, so two serializations of the same object compare equal.
type pdfValue struct {
	kind  byte // 'n' name, 'N' number, 's' string, 'k' keyword, 'r' reference, 'a' array, 'd' dict; 0 = absent
	canon string
	ref   int
	items []pdfValue
	dict  map[string]pdfValue
	// Set by dictAt for a top-level object followed by `stream`.
	stream bool
	body   []byte // the raw stream body; set with spanOK
	span   []byte // see readStreamSpan
	spanOK bool
}

func (v *pdfValue) nameOf(key string) string {
	if e, ok := v.dict[key]; ok && e.kind == 'n' {
		return e.canon
	}
	return ""
}

var (
	errValue         = errors.New("pades: malformed PDF value")
	errTooMuchToRead = errors.New("pades: document needs too much parsing to check")
)

type pdfLexer struct {
	b     []byte
	i     int
	limit int
	depth int
}

func newLexer(b []byte, at int) *pdfLexer {
	limit := len(b)
	if at+maxDictWalk < limit {
		limit = at + maxDictWalk
	}
	return &pdfLexer{b: b, i: at, limit: limit}
}

func isPDFWhite(c byte) bool {
	return c == 0 || c == '\t' || c == '\n' || c == '\f' || c == '\r' || c == ' '
}

func isPDFDelim(c byte) bool { return strings.IndexByte("()<>[]{}/%", c) >= 0 }

func (l *pdfLexer) skipWS() {
	for l.i < l.limit {
		c := l.b[l.i]
		switch {
		case isPDFWhite(c):
			l.i++
		case c == '%':
			for l.i < l.limit && l.b[l.i] != '\n' && l.b[l.i] != '\r' {
				l.i++
			}
		default:
			return
		}
	}
}

func (l *pdfLexer) regular() string {
	j := l.i
	for j < l.limit && !isPDFWhite(l.b[j]) && !isPDFDelim(l.b[j]) {
		j++
	}
	s := string(l.b[l.i:j])
	l.i = j
	return s
}

func (l *pdfLexer) value() (pdfValue, error) {
	l.skipWS()
	if l.i >= l.limit {
		return pdfValue{}, errValue
	}
	c := l.b[l.i]
	switch {
	case c == '/':
		l.i++
		return pdfValue{kind: 'n', canon: "/" + decodeName(l.regular())}, nil
	case c == '(':
		s, err := l.literal()
		return pdfValue{kind: 's', canon: "s:" + hex.EncodeToString(s)}, err
	case c == '<' && l.i+1 < l.limit && l.b[l.i+1] == '<':
		return l.dictValue()
	case c == '<':
		s, err := l.hexString()
		return pdfValue{kind: 's', canon: "s:" + hex.EncodeToString(s)}, err
	case c == '[':
		return l.arrayValue()
	case c == '+' || c == '-' || c == '.' || (c >= '0' && c <= '9'):
		return l.numberOrRef()
	case !isPDFDelim(c):
		kw := l.regular()
		if kw == "true" || kw == "false" || kw == "null" {
			return pdfValue{kind: 'k', canon: kw}, nil
		}
	}
	return pdfValue{}, errValue
}

func (l *pdfLexer) enter() error {
	l.depth++
	if l.depth > maxValueDepth {
		return errValue
	}
	return nil
}

func (l *pdfLexer) dictValue() (pdfValue, error) {
	if err := l.enter(); err != nil {
		return pdfValue{}, err
	}
	defer func() { l.depth-- }()
	l.i += 2
	d := map[string]pdfValue{}
	for {
		l.skipWS()
		if l.i+1 < l.limit && l.b[l.i] == '>' && l.b[l.i+1] == '>' {
			l.i += 2
			break
		}
		if l.i >= l.limit || l.b[l.i] != '/' {
			return pdfValue{}, errValue
		}
		k, err := l.value()
		if err != nil {
			return pdfValue{}, err
		}
		v, err := l.value()
		if err != nil {
			return pdfValue{}, err
		}
		d[k.canon] = v
	}
	keys := make([]string, 0, len(d))
	for k := range d {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	var sb strings.Builder
	sb.WriteString("<<")
	for _, k := range keys {
		sb.WriteString(k)
		sb.WriteByte(' ')
		sb.WriteString(d[k].canon)
		sb.WriteByte(' ')
	}
	sb.WriteString(">>")
	return pdfValue{kind: 'd', canon: sb.String(), dict: d}, nil
}

func (l *pdfLexer) arrayValue() (pdfValue, error) {
	if err := l.enter(); err != nil {
		return pdfValue{}, err
	}
	defer func() { l.depth-- }()
	l.i++
	var items []pdfValue
	parts := []string{}
	for {
		l.skipWS()
		if l.i < l.limit && l.b[l.i] == ']' {
			l.i++
			break
		}
		v, err := l.value()
		if err != nil {
			return pdfValue{}, err
		}
		items = append(items, v)
		parts = append(parts, v.canon)
	}
	return pdfValue{kind: 'a', canon: "[" + strings.Join(parts, " ") + "]", items: items}, nil
}

func (l *pdfLexer) numberOrRef() (pdfValue, error) {
	tok := l.regular()
	f, err := strconv.ParseFloat(tok, 64)
	if err != nil {
		return pdfValue{}, errValue
	}
	num := pdfValue{kind: 'N', canon: strconv.FormatFloat(f, 'g', -1, 64)}
	n, err := strconv.Atoi(tok)
	if err != nil || n < 0 || tok[0] == '+' {
		return num, nil //nolint:nilerr // not an integer: the token is the plain number already parsed, not a reference
	}
	save := l.i
	l.skipWS()
	gen := l.regular()
	if g, err := strconv.Atoi(gen); err == nil && g >= 0 {
		l.skipWS()
		if l.i < l.limit && l.b[l.i] == 'R' && (l.i+1 >= l.limit || isPDFWhite(l.b[l.i+1]) || isPDFDelim(l.b[l.i+1])) {
			l.i++
			return pdfValue{kind: 'r', canon: fmt.Sprintf("%d %d R", n, g), ref: n}, nil
		}
	}
	l.i = save
	return num, nil
}

func (l *pdfLexer) literal() ([]byte, error) {
	l.i++ // (
	var out []byte
	depth := 1
	for l.i < l.limit {
		c := l.b[l.i]
		l.i++
		switch c {
		case '(':
			depth++
			out = append(out, c)
		case ')':
			depth--
			if depth == 0 {
				return out, nil
			}
			out = append(out, c)
		case '\r':
			if l.i < l.limit && l.b[l.i] == '\n' {
				l.i++
			}
			out = append(out, '\n')
		case '\\':
			if l.i >= l.limit {
				return nil, errValue
			}
			e := l.b[l.i]
			l.i++
			switch e {
			case 'n':
				out = append(out, '\n')
			case 'r':
				out = append(out, '\r')
			case 't':
				out = append(out, '\t')
			case 'b':
				out = append(out, '\b')
			case 'f':
				out = append(out, '\f')
			case '\r':
				if l.i < l.limit && l.b[l.i] == '\n' {
					l.i++
				}
			case '\n':
			default:
				if e >= '0' && e <= '7' {
					v := int(e - '0')
					for k := 0; k < 2 && l.i < l.limit && l.b[l.i] >= '0' && l.b[l.i] <= '7'; k++ {
						v = v*8 + int(l.b[l.i]-'0')
						l.i++
					}
					out = append(out, byte(v)) // #nosec G115 -- ISO 32000 7.3.4.2: high-order overflow of a 3-digit octal escape is ignored, which byte() truncation implements
				} else {
					out = append(out, e)
				}
			}
		default:
			out = append(out, c)
		}
	}
	return nil, errValue
}

func (l *pdfLexer) hexString() ([]byte, error) {
	l.i++ // <
	var digits []byte
	for l.i < l.limit {
		c := l.b[l.i]
		l.i++
		switch {
		case c == '>':
			if len(digits)%2 == 1 {
				digits = append(digits, '0')
			}
			out := make([]byte, len(digits)/2)
			if _, err := hex.Decode(out, digits); err != nil {
				return nil, errValue
			}
			return out, nil
		case isPDFWhite(c):
		case (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F'):
			digits = append(digits, c)
		default:
			return nil, errValue
		}
	}
	return nil, errValue
}

// decodeName resolves #xx escapes in a PDF name.
func decodeName(s string) string {
	if !strings.Contains(s, "#") {
		return s
	}
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		if s[i] == '#' && i+2 < len(s) {
			if v, err := strconv.ParseUint(s[i+1:i+3], 16, 8); err == nil {
				b.WriteByte(byte(v))
				i += 2
				continue
			}
		}
		b.WriteByte(s[i])
	}
	return b.String()
}
